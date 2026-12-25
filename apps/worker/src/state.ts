import { CANON_VERSION } from "@verishift/core";
import type { Candidate, FailedSource } from "@verishift/db";

// A page that shows something new on this many checks in a row changes on every load.
const MAX_CANDIDATE_STREAK = 3;

const MAX_FAILURES = 3;
const HOUR = 3600;
const FIRST_WAIT = 6 * HOUR;
const LONG_WAIT = 24 * HOUR;
const MAX_WAIT = 7 * LONG_WAIT;
// A claim takes pages up to 5 minutes early, and that would be too soon for a Retry-After.
const CLAIM_TOLERANCE = 5 * 60;

export interface SeenContent {
  contentHash: string;
  // Null before the first version of a page is saved.
  baselineHash: string | null;
  candidate: Candidate | null;
  candidateStreak: number;
}

export type ContentDecision =
  | { outcome: "baseline" | "unchanged" | "confirmed" | "unstable" }
  | { outcome: "candidate"; streak: number };

// A change counts only when the same new content is seen twice. Every check of a page with an open candidate
// is its recheck.
export function decideContent({ contentHash, baselineHash, candidate, candidateStreak }: SeenContent): ContentDecision {
  if (baselineHash === null) return { outcome: "baseline" };
  if (contentHash === baselineHash) return { outcome: "unchanged" };

  // Texts of two cleaner versions can't be compared, so the change has to be seen twice again.
  if (candidate && candidate.canonVersion !== CANON_VERSION) return { outcome: "candidate", streak: 1 };
  if (contentHash === candidate?.contentHash) return { outcome: "confirmed" };

  const streak = candidateStreak + 1;
  return streak < MAX_CANDIDATE_STREAK ? { outcome: "candidate", streak } : { outcome: "unstable" };
}

export interface Failure {
  // "refused" is the site's 403 or 429, "no_answer" a timeout or a network error, "forbidden" a rule in robots.txt.
  kind: "refused" | "no_answer" | "forbidden" | "other";
  reason: string;
  retryAfterSeconds: number | null;
}

export type FailureDecision = Pick<FailedSource, "failCount" | "status" | "waitSeconds">;

// The third failure in a row, or a site that wants us to stay out, stops the checks until a person brings the page back.
export function decideFailure({ kind, retryAfterSeconds }: Failure, previousFailures: number): FailureDecision {
  const failCount = previousFailures + 1;
  const wait = failCount === 1 && kind !== "refused" ? FIRST_WAIT : LONG_WAIT;
  const requestedWait = retryAfterSeconds === null ? 0 : retryAfterSeconds + CLAIM_TOLERANCE;
  const waitSeconds = Math.min(Math.max(wait, requestedWait), MAX_WAIT);

  if (failCount >= MAX_FAILURES || kind === "forbidden") return { failCount, status: "dead", waitSeconds };
  return { failCount, status: kind === "refused" ? "blocked" : null, waitSeconds };
}

// Our own failure must not count towards "dead".
export function ignoreFailure(previousFailures: number): FailureDecision {
  return { failCount: previousFailures, status: null, waitSeconds: FIRST_WAIT };
}
