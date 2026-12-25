import {
  type ClaimedSource,
  claimDueSources,
  type FailedSource,
  finishRun,
  type HttpDatabase,
  type RunSummary,
  saveFailures,
  saveRobotsChecks,
  saveUnchanged,
  startRun,
  type UnchangedSource,
} from "@verishift/db";
import type { CheckResult } from "./check.ts";
import { decideFailure, ignoreFailure } from "./state.ts";

export type CheckFn = (source: ClaimedSource) => Promise<CheckResult>;

const MAX_ERROR_LENGTH = 1_000;
// One hanging check must not hold back the results of the others.
const CHECK_DEADLINE_MS = 60_000;
// So many pages without one answer means that the problem is ours.
const MIN_PAGES_FOR_OUTAGE = 3;

// One run: claims the due pages, checks each one on its own and saves what the checks found.
export async function runTick(db: HttpDatabase, check: CheckFn): Promise<void> {
  const runId = await startRun(db);
  const summary: RunSummary = {
    claimed: 0,
    fetched: 0,
    changed: 0,
    confirmed: 0,
    noise: 0,
    failed: 0,
    subrequests: 0,
    error: null,
  };

  let status: "succeeded" | "failed";
  try {
    const claimed = await claimDueSources(db);
    summary.claimed = claimed.length;
    await saveResults(db, claimed, await Promise.allSettled(claimed.map((source) => withDeadline(check(source)))), summary);
    // The pages failed too, but the crashes are ours: an outage must not look like a good run.
    status = summary.error !== null && summary.fetched === 0 ? "failed" : "succeeded";
  } catch (error) {
    await finishRun(db, runId, "failed", { ...summary, error: messageOf(error) });
    throw error;
  }
  await finishRun(db, runId, status, summary);
}

async function saveResults(
  db: HttpDatabase,
  claimed: ClaimedSource[],
  results: PromiseSettledResult<CheckResult>[],
  summary: RunSummary,
): Promise<void> {
  const unchanged: UnchangedSource[] = [];
  const failed: FailedSource[] = [];
  const robotsAllowed: number[] = [];
  const errors: string[] = [];
  const isOutage = results.length >= MIN_PAGES_FOR_OUTAGE && results.every(hasNoAnswer);

  results.forEach((result, index) => {
    const { id, lease, candidate, failCount } = claimed[index]!;
    if (result.status === "rejected") {
      failed.push({ id, lease, reason: "crashed", ...ignoreFailure(failCount) });
      errors.push(`Source ${id}: ${messageOf(result.reason)}`);
      console.error(`Source ${id} crashed: ${messageOf(result.reason)}`);
      return;
    }

    const check = result.value;
    console.log(JSON.stringify({ source: id, status: check.status, reason: "failure" in check ? check.failure.reason : undefined }));
    summary.subrequests += check.subrequests;
    if (check.isRobotsAllowed) robotsAllowed.push(id);
    if (check.status === "failed") {
      const { failure } = check;
      const decision = isOutage ? ignoreFailure(failCount) : decideFailure(failure, failCount);
      failed.push({ id, lease, reason: failure.reason, ...decision });
      if (check.isFetched) summary.fetched++;
      return;
    }
    summary.fetched++;
    if (check.status === "unchanged") unchanged.push({ id, lease, etag: check.etag, lastModified: check.lastModified });
    if (check.status === "candidate") summary.changed++;
    if (check.status === "confirmed") summary.confirmed++;
    else if (candidate) summary.noise++;
  });

  summary.failed = failed.length;
  if (isOutage) errors.unshift("No page answered, so the failures don't count");
  if (errors.length > 0) summary.error = errors.join("\n").slice(0, MAX_ERROR_LENGTH);
  await Promise.all([saveUnchanged(db, unchanged), saveFailures(db, failed), saveRobotsChecks(db, robotsAllowed)]);
}

function hasNoAnswer(result: PromiseSettledResult<CheckResult>): boolean {
  if (result.status === "rejected") return true;
  return result.value.status === "failed" && result.value.failure.kind === "no_answer";
}

async function withDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No result after ${CHECK_DEADLINE_MS / 1000} s`)), CHECK_DEADLINE_MS);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function messageOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error).slice(0, MAX_ERROR_LENGTH);
  const cause = error.cause instanceof Error ? `${error.cause.message}: ` : "";
  return `${cause}${error.message}`.slice(0, MAX_ERROR_LENGTH);
}
