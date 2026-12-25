import {
  type ClaimedSource,
  claimDueSources,
  type FailedSource,
  finishRun,
  type HttpDatabase,
  type RunSummary,
  saveFailures,
  saveUnchanged,
  startRun,
  type UnchangedSource,
} from "@verishift/db";
import type { CheckResult } from "./check.ts";

export type CheckFn = (source: ClaimedSource) => Promise<CheckResult>;

const MAX_ERROR_LENGTH = 1_000;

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
    await saveResults(db, claimed, await Promise.allSettled(claimed.map(check)), summary);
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
  const crashes: string[] = [];

  results.forEach((result, index) => {
    const { id, lease, candidate } = claimed[index]!;
    if (result.status === "rejected") {
      failed.push({ id, lease, reason: "crashed", isCrash: true });
      crashes.push(`Source ${id}: ${messageOf(result.reason)}`);
      console.error(`Source ${id} crashed: ${messageOf(result.reason)}`);
      return;
    }

    const check = result.value;
    console.log(JSON.stringify({ source: id, status: check.status, reason: "reason" in check ? check.reason : undefined }));
    summary.subrequests += check.subrequests;
    if (check.status === "failed") {
      failed.push({ id, lease, reason: check.reason, isCrash: false });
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
  if (crashes.length > 0) summary.error = crashes.join("\n").slice(0, MAX_ERROR_LENGTH);
  await Promise.all([saveUnchanged(db, unchanged), saveFailures(db, failed)]);
}

function messageOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error).slice(0, MAX_ERROR_LENGTH);
  const cause = error.cause instanceof Error ? `${error.cause.message}: ` : "";
  return `${cause}${error.message}`.slice(0, MAX_ERROR_LENGTH);
}
