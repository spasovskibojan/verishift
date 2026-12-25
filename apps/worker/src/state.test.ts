import { CANON_VERSION } from "@verishift/core";
import { describe, expect, it } from "vitest";
import { type ContentDecision, decideContent, type SeenContent } from "./state.ts";

const candidate = (contentHash: string, canonVersion = CANON_VERSION) => ({ contentHash, canonVersion });

describe("decideContent", () => {
  const seen = (fields: Partial<SeenContent>): SeenContent => ({
    contentHash: "a",
    baselineHash: "a",
    candidate: null,
    candidateStreak: 0,
    ...fields,
  });

  it.each<[string, Partial<SeenContent>, ContentDecision]>([
    ["the first version", { baselineHash: null }, { outcome: "baseline" }],
    ["the same content", {}, { outcome: "unchanged" }],
    ["new content", { contentHash: "b" }, { outcome: "candidate", streak: 1 }],
    ["the candidate again", { contentHash: "b", candidate: candidate("b"), candidateStreak: 1 }, { outcome: "confirmed" }],
    ["the second candidate again", { contentHash: "c", candidate: candidate("c"), candidateStreak: 2 }, { outcome: "confirmed" }],
    ["the baseline after a candidate", { candidate: candidate("b"), candidateStreak: 1 }, { outcome: "unchanged" }],
    ["something else than the candidate", { contentHash: "c", candidate: candidate("b"), candidateStreak: 1 }, { outcome: "candidate", streak: 2 }],
    ["a third different version in a row", { contentHash: "d", candidate: candidate("c"), candidateStreak: 2 }, { outcome: "unstable" }],
    ["new content after the 7-day break", { contentHash: "e", candidateStreak: 0 }, { outcome: "candidate", streak: 1 }],
    [
      "the baseline after a candidate of an older cleaner",
      { candidate: candidate("b", CANON_VERSION - 1), candidateStreak: 1 },
      { outcome: "unchanged" },
    ],
    [
      "new content after a candidate of an older cleaner",
      { contentHash: "b", candidate: candidate("b", CANON_VERSION - 1), candidateStreak: 2 },
      { outcome: "candidate", streak: 1 },
    ],
  ])("%s", (_name, fields, decision) => {
    expect(decideContent(seen(fields))).toEqual(decision);
  });
});
