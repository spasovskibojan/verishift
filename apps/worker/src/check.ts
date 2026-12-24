import {
  CANON_VERSION,
  canonicalize,
  checkQuality,
  type FetchFn,
  type FetchPageResult,
  fetchPage,
  fingerprint,
} from "@verishift/core";
import { type ClaimedSource, type HttpDatabase, hasRawPage, saveVersion } from "@verishift/db";
import { deleteRaw, putRaw } from "./raw.ts";

export interface CheckDependencies {
  db: HttpDatabase;
  raw: KVNamespace;
  fetch: FetchFn;
}

type CheckOutcome =
  // Nothing was written: the tick saves all unchanged sources in one query.
  | { status: "unchanged"; etag: string | null; lastModified: string | null }
  | { status: "baseline" | "changed" }
  | { status: "failed"; reason: string; isFetched: boolean };

export type CheckResult = CheckOutcome & { subrequests: number };

// Checks one page. Safe to run twice, because Cloudflare may repeat a call.
export async function checkSource(source: ClaimedSource, { db, raw, fetch }: CheckDependencies): Promise<CheckResult> {
  // A 304 only means "same as the baseline" when the validators and the cleaner are the baseline's.
  const canUseValidators = !source.hasOpenCandidate && source.baseline?.canonVersion === CANON_VERSION;
  const validators = canUseValidators ? { etag: source.etag, lastModified: source.lastModified } : {};
  const page = await fetchPage(source.url, { fetch, ...validators });
  const { subrequests } = page;

  if (page.status === "not_modified") {
    return { status: "unchanged", etag: source.etag, lastModified: source.lastModified, subrequests };
  }
  if (page.status !== "ok") return { status: "failed", reason: failureReason(page), isFetched: false, subrequests };

  const blocks = canonicalize(page.html);
  const quality = checkQuality(blocks);
  if (!quality.useful) return { status: "failed", reason: quality.reason, isFetched: true, subrequests };

  const { contentHash, blockHashes } = await fingerprint(blocks);
  const { etag, lastModified } = page;
  if (source.baseline?.canonVersion === CANON_VERSION && source.baseline.contentHash === contentHash) {
    return { status: "unchanged", etag, lastModified, subrequests };
  }

  const version = { sourceId: source.id, canonVersion: CANON_VERSION, contentHash };
  const isStored = await hasRawPage(db, version);
  const rawKey = isStored ? null : await putRaw(raw, { sourceId: source.id, fetchedAt: new Date(), html: page.html });
  const staleKeys = await saveVersion(db, { ...version, blocks, blockHashes, rawKey, etag, lastModified });
  await deleteRaw(raw, staleKeys);

  const storageCalls = 2 + (isStored ? 0 : 1) + staleKeys.length;
  return { status: source.baseline ? "changed" : "baseline", subrequests: subrequests + storageCalls };
}

function failureReason(page: Exclude<FetchPageResult, { status: "ok" | "not_modified" }>): string {
  switch (page.status) {
    case "http_error":
      return `http_${page.httpStatus}`;
    case "redirected":
      return `redirected: ${page.location}`;
    case "blocked":
      return `blocked_url: ${page.reason}`;
    case "network_error":
      return `network_error: ${page.message}`;
    default:
      return page.status;
  }
}
