import {
  CANON_VERSION,
  canonicalize,
  checkQuality,
  checkRobots,
  compareBlocks,
  type FetchFn,
  type FetchPageResult,
  fetchPage,
  type Fingerprint,
  fingerprint,
} from "@verishift/core";
import {
  type Baseline,
  type ClaimedSource,
  type HttpDatabase,
  hasRawPage,
  replaceBaseline,
  saveUnstable,
  saveVersion,
} from "@verishift/db";
import { deleteRaw, getRaw, putRaw } from "./raw.ts";
import { decideContent, type Failure } from "./state.ts";

// One KV read and one database call.
const RECLEAN_CALLS = 2;
// Less than the 10 s of the page, so a slow robots.txt can't use up the time of the download.
const REDIRECT_ROBOTS_TIMEOUT_MS = 3_000;
const REFUSED_STATUSES = new Set([403, 429]);
const FORBIDDEN: Failure = { kind: "forbidden", reason: "robots_disallowed", retryAfterSeconds: null };

export interface CheckDependencies {
  db: HttpDatabase;
  raw: KVNamespace;
  fetch: FetchFn;
}

type CheckOutcome =
  // Nothing was written: the tick saves all unchanged sources in one query.
  | { status: "unchanged"; etag: string | null; lastModified: string | null }
  | { status: "baseline" | "candidate" | "confirmed" | "unstable" }
  | { status: "failed"; failure: Failure; isFetched: boolean };

export type CheckResult = CheckOutcome & {
  subrequests: number;
  // True when robots.txt was read and allows the page.
  isRobotsAllowed: boolean;
};
type PageResult = CheckOutcome & { subrequests: number };

// Checks one page. Safe to run twice, because Cloudflare may repeat a call.
export async function checkSource(source: ClaimedSource, dependencies: CheckDependencies): Promise<CheckResult> {
  if (!source.isRobotsCheckDue) return { ...(await checkPage(source, dependencies)), isRobotsAllowed: false };

  const robots = await checkRobots(source.url, dependencies);
  if (robots.answer === "disallowed") {
    return { status: "failed", failure: FORBIDDEN, isFetched: false, isRobotsAllowed: false, subrequests: robots.subrequests };
  }
  const page = await checkPage(source, dependencies);
  return { ...page, isRobotsAllowed: robots.answer === "allowed", subrequests: robots.subrequests + page.subrequests };
}

async function checkPage(source: ClaimedSource, { db, raw, fetch }: CheckDependencies): Promise<PageResult> {
  // A 304 only means "same as the baseline" when the validators and the cleaner are the baseline's.
  const canUseValidators = source.candidate === null && source.baseline?.canonVersion === CANON_VERSION;
  const validators = canUseValidators ? { etag: source.etag, lastModified: source.lastModified } : {};
  let subrequests = 0;
  const mayFollow = async (url: string) => {
    const robots = await checkRobots(url, { fetch, timeoutMs: REDIRECT_ROBOTS_TIMEOUT_MS });
    subrequests += robots.subrequests;
    return robots.answer !== "disallowed";
  };
  const page = await fetchPage(source.url, { fetch, mayFollow, ...validators });
  subrequests += page.subrequests;

  if (page.status === "not_modified") {
    return { status: "unchanged", etag: source.etag, lastModified: source.lastModified, subrequests };
  }
  if (page.status !== "ok") return { status: "failed", failure: failureOf(page), isFetched: false, subrequests };

  const blocks = canonicalize(page.html);
  const quality = checkQuality(blocks);
  if (!quality.useful) {
    const failure: Failure = { kind: "other", reason: quality.reason, retryAfterSeconds: null };
    return { status: "failed", failure, isFetched: true, subrequests };
  }

  const { contentHash, blockHashes } = await fingerprint(blocks);
  const { etag, lastModified } = page;
  let baseline: Fingerprint | null = source.baseline;
  if (source.baseline && source.baseline.canonVersion !== CANON_VERSION) {
    baseline = await recleanBaseline(source.id, source.baseline, { db, raw });
    subrequests += RECLEAN_CALLS;
  }

  const { candidate, candidateStreak } = source;
  const decision = decideContent({ contentHash, baselineHash: baseline?.contentHash ?? null, candidate, candidateStreak });
  if (decision.outcome === "unchanged") return { status: "unchanged", etag, lastModified, subrequests };
  if (decision.outcome === "unstable") {
    await saveUnstable(db, source);
    return { status: "unstable", subrequests: subrequests + 1 };
  }

  const version = { sourceId: source.id, canonVersion: CANON_VERSION, contentHash };
  const isStored = await hasRawPage(db, version);
  const rawKey = isStored ? null : await putRaw(raw, { sourceId: source.id, fetchedAt: new Date(), html: page.html });
  const { removed, added } = compareBlocks(baseline?.blockHashes ?? [], blockHashes);
  const { isSaved, staleKeys } = await saveVersion(db, {
    ...version,
    lease: source.lease,
    outcome: decision.outcome,
    candidateStreak: decision.outcome === "candidate" ? decision.streak : 0,
    changedBlocks: [...removed, ...added],
    blocks,
    blockHashes,
    rawKey,
    etag,
    lastModified,
  });
  if (!isSaved) {
    if (rawKey) await deleteRaw(raw, [rawKey]);
    throw new Error("The reservation of the page was gone, so nothing was saved");
  }
  await deleteRaw(raw, staleKeys);

  const storageCalls = 2 + (isStored ? 0 : 1) + staleKeys.length;
  return { status: decision.outcome, subrequests: subrequests + storageCalls };
}

// After a cleaner update the old and the new text can't be compared. Without this step every page would look changed.
async function recleanBaseline(
  sourceId: number,
  baseline: Baseline,
  { db, raw }: Pick<CheckDependencies, "db" | "raw">,
): Promise<Fingerprint> {
  const html = baseline.rawKey && (await getRaw(raw, baseline.rawKey));
  if (!html) throw new Error(`Raw page of baseline ${baseline.id} is missing`);

  const blocks = canonicalize(html);
  const { contentHash, blockHashes } = await fingerprint(blocks);
  await replaceBaseline(db, {
    sourceId,
    oldBaselineId: baseline.id,
    canonVersion: CANON_VERSION,
    contentHash,
    blocks,
    blockHashes,
  });
  return { contentHash, blockHashes };
}

function failureOf(page: Exclude<FetchPageResult, { status: "ok" | "not_modified" }>): Failure {
  const failure = (reason: string, kind: Failure["kind"] = "other"): Failure => ({ kind, reason, retryAfterSeconds: null });

  switch (page.status) {
    case "http_error":
      return {
        kind: REFUSED_STATUSES.has(page.httpStatus) ? "refused" : "other",
        reason: `http_${page.httpStatus}`,
        retryAfterSeconds: page.retryAfterSeconds,
      };
    case "redirect_forbidden":
      return FORBIDDEN;
    case "redirected":
      return failure(`redirected: ${page.location}`);
    case "blocked":
      return failure(`blocked_url: ${page.reason}`);
    case "timeout":
      return failure("timeout", "no_answer");
    case "network_error":
      return failure(`network_error: ${page.message}`, "no_answer");
    default:
      return failure(page.status);
  }
}
