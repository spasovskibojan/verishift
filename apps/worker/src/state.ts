import { CANON_VERSION } from "@verishift/core";
import type { Candidate } from "@verishift/db";

// A page that shows something new on this many checks in a row changes on every load.
const MAX_CANDIDATE_STREAK = 3;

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
