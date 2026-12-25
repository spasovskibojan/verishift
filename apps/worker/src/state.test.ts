import { CANON_VERSION } from "@verishift/core";
import { describe, expect, it } from "vitest";
import { type ContentDecision, decideContent, decideFailure, type Failure, type FailureDecision, type SeenContent } from "./state.ts";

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

describe("decideFailure", () => {
  const HOUR = 3600;
  const timeout: Failure = { kind: "no_answer", reason: "timeout", retryAfterSeconds: null };
  const refused = (retryAfterSeconds: number | null = null): Failure => ({ kind: "refused", reason: "http_429", retryAfterSeconds });

  it.each<[string, Failure, number, FailureDecision]>([
    ["the first failure", timeout, 0, { failCount: 1, status: null, waitSeconds: 6 * HOUR }],
    ["the second in a row", timeout, 1, { failCount: 2, status: null, waitSeconds: 24 * HOUR }],
    ["the third in a row", timeout, 2, { failCount: 3, status: "dead", waitSeconds: 24 * HOUR }],
    ["a page that a person brought back without resetting the count", timeout, 3, { failCount: 4, status: "dead", waitSeconds: 24 * HOUR }],
    ["a refusal", refused(), 0, { failCount: 1, status: "blocked", waitSeconds: 24 * HOUR }],
    ["a refusal with a short Retry-After", refused(60), 0, { failCount: 1, status: "blocked", waitSeconds: 24 * HOUR }],
    ["a refusal with a long Retry-After", refused(48 * HOUR), 1, { failCount: 2, status: "blocked", waitSeconds: 48 * HOUR + 300 }],
    ["a refusal with an endless Retry-After", refused(1e12), 0, { failCount: 1, status: "blocked", waitSeconds: 7 * 24 * HOUR }],
    [
      "a rule in robots.txt",
      { kind: "forbidden", reason: "robots_disallowed", retryAfterSeconds: null },
      0,
      { failCount: 1, status: "dead", waitSeconds: 6 * HOUR },
    ],
    ["the third refusal", refused(), 2, { failCount: 3, status: "dead", waitSeconds: 24 * HOUR }],
    [
      "a 503 that asks for more time",
      { kind: "other", reason: "http_503", retryAfterSeconds: 10 * HOUR },
      0,
      { failCount: 1, status: null, waitSeconds: 10 * HOUR + 300 },
    ],
  ])("%s", (_name, failure, previousFailures, decision) => {
    expect(decideFailure(failure, previousFailures)).toEqual(decision);
  });
});
