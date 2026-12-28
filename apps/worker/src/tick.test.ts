import type { ClaimedSource, HttpDatabase } from "@verishift/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckResult } from "./check.ts";
import type { Failure } from "./state.ts";
import { runTick } from "./tick.ts";

const store = vi.hoisted(() => ({
  startRun: vi.fn(),
  claimDueSources: vi.fn(),
  saveUnchanged: vi.fn(),
  saveFailures: vi.fn(),
  saveRobotsChecks: vi.fn(),
  finishRun: vi.fn(),
}));
vi.mock("@verishift/db", () => store);

const db = {} as HttpDatabase;
const claim = (ids: number[]) => store.claimDueSources.mockResolvedValue(ids.map((id) => ({ id, url: `https://site${id}.com/pricing`, lease: `lease ${id}`, candidate: null, failCount: 1 }) as ClaimedSource));

const failed = (reason: string, kind: Failure["kind"] = "other", isFetched = false): CheckResult => ({
  status: "failed",
  failure: { kind, reason, retryAfterSeconds: null },
  isFetched,
  isRobotsAllowed: false,
  subrequests: 1,
});

beforeEach(() => {
  vi.resetAllMocks();
  for (const method of ["log", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  store.startRun.mockResolvedValue(5);
});

describe("runTick", () => {
  it("saves every kind of result, also when one check crashes", async () => {
    claim([1, 2, 3, 4, 5, 6]);
    const results: Record<number, CheckResult> = {
      1: { status: "unchanged", etag: '"a"', lastModified: null, subrequests: 1, isRobotsAllowed: false },
      2: { status: "baseline", subrequests: 4, isRobotsAllowed: false },
      3: { status: "candidate", subrequests: 5, isRobotsAllowed: false },
      4: failed("no_prices", "other", true),
      5: failed("timeout", "no_answer"),
    };
    await runTick(db, async ({ id }) => {
      if (id === 6) throw new Error("Durable Object exceeded its CPU time limit");
      return results[id]!;
    });

    expect(store.saveUnchanged).toHaveBeenCalledExactlyOnceWith(db, [{ id: 1, lease: "lease 1", etag: '"a"', lastModified: null }]);
    expect(store.saveFailures).toHaveBeenCalledExactlyOnceWith(db, [
      { id: 4, lease: "lease 4", reason: "no_prices", failCount: 2, status: null, waitSeconds: 86_400 },
      { id: 5, lease: "lease 5", reason: "timeout", failCount: 2, status: null, waitSeconds: 86_400 },
      { id: 6, lease: "lease 6", reason: "crashed", failCount: 1, status: null, waitSeconds: 21_600 },
    ]);
    expect(store.finishRun).toHaveBeenCalledExactlyOnceWith(db, 5, "failed", {
      claimed: 6,
      fetched: 4,
      changed: 1,
      confirmed: 0,
      noise: 0,
      failed: 3,
      subrequests: 12,
      error: "Source 6 (https://site6.com/pricing): Durable Object exceeded its CPU time limit",
    });
  });

  it("counts confirmed changes, and candidates that turned out to be noise", async () => {
    const candidate = { contentHash: "b", canonVersion: 2 };
    const sources = [1, 2, 3, 4, 5].map((id) => ({ id, lease: "x", candidate }) as ClaimedSource);
    store.claimDueSources.mockResolvedValue(sources);
    const results: Record<number, CheckResult> = {
      1: { status: "confirmed", subrequests: 1, isRobotsAllowed: false },
      2: { status: "unchanged", etag: null, lastModified: null, subrequests: 1, isRobotsAllowed: false },
      3: { status: "candidate", subrequests: 1, isRobotsAllowed: false },
      4: { status: "unstable", subrequests: 1, isRobotsAllowed: false },
      5: failed("timeout", "no_answer"),
    };
    await runTick(db, async ({ id }) => results[id]!);
    expect(store.finishRun.mock.calls[0]![3]).toMatchObject({ confirmed: 1, noise: 3, changed: 1, failed: 1 });
  });

  it("remembers which sites allowed us", async () => {
    claim([1, 2, 3]);
    await runTick(db, async ({ id }) => ({ ...failed("http_500"), isRobotsAllowed: id !== 2 }));
    expect(store.saveRobotsChecks).toHaveBeenCalledExactlyOnceWith(db, [1, 3]);
  });

  it("marks the run as failed when crashes left no page checked", async () => {
    claim([1, 2]);
    const result = await runTick(db, async ({ id }) => {
      if (id === 1) throw new Error("KV PUT failed: 429");
      return failed("timeout", "no_answer");
    });
    expect(store.finishRun).toHaveBeenCalledExactlyOnceWith(db, 5, "failed", expect.objectContaining({ fetched: 0, failed: 2 }));
    expect(result).toBe("failed");
  });

  it("marks the run as failed when one check crashed, because nothing else shows it", async () => {
    claim([1, 2]);
    const result = await runTick(db, async ({ id }) => {
      if (id === 1) throw new Error("KV PUT failed: 429");
      return { status: "unchanged", etag: null, lastModified: null, subrequests: 1, isRobotsAllowed: false };
    });
    expect(result).toBe("failed");
  });

  it("fails when the results can't be saved", async () => {
    claim([1]);
    store.saveFailures.mockRejectedValueOnce(new Error("Neon is down"));
    await expect(runTick(db, async () => failed("http_500"))).rejects.toThrow("Neon is down");
  });

  it("doesn't blame the run when the pages themselves fail", async () => {
    claim([1]);
    await runTick(db, async () => failed("http_500"));
    expect(store.finishRun).toHaveBeenCalledExactlyOnceWith(db, 5, "succeeded", expect.objectContaining({ failed: 1 }));
  });

  describe("an outage on our side", () => {
    const savedFailures = () => store.saveFailures.mock.calls[0]![1];

    it("counts against no page when none of them answers", async () => {
      claim([1, 2, 3]);
      await runTick(db, async ({ id }) => {
        if (id === 3) throw new Error("Durable Object reset");
        return failed("timeout", "no_answer");
      });
      expect(savedFailures()).toMatchObject([1, 2, 3].map((id) => ({ id, failCount: 1, status: null, waitSeconds: 21_600 })));
      const error = expect.stringMatching(/^No page answered.*\nSource 3 \(https:\/\/site3\.com\/pricing\): Durable Object reset$/s);
      expect(store.finishRun).toHaveBeenCalledExactlyOnceWith(db, 5, "failed", expect.objectContaining({ error }));
    });

    it.each([
      ["one page answers, even with an error", [1, 2, 3], failed("http_500")],
      ["only two pages were due", [1, 2], failed("timeout", "no_answer")],
    ])("isn't assumed when %s", async (_name, ids, last) => {
      claim(ids);
      await runTick(db, async ({ id }) => (id === ids.length ? last : failed("timeout", "no_answer")));
      expect(savedFailures()).toMatchObject(ids.map((id) => ({ id, failCount: 2 })));
    });
  });

  it("gives up on a check that hangs, and saves the others", async () => {
    vi.useFakeTimers();
    try {
      claim([1, 2]);
      const run = runTick(db, ({ id }) =>
        id === 1
          ? new Promise<never>(() => {})
          : Promise.resolve({ status: "unchanged", etag: null, lastModified: null, subrequests: 1, isRobotsAllowed: false }),
      );
      await vi.advanceTimersByTimeAsync(60_000);
      await run;
    } finally {
      vi.useRealTimers();
    }
    expect(store.saveUnchanged.mock.calls[0]![1]).toMatchObject([{ id: 2 }]);
    expect(store.saveFailures.mock.calls[0]![1]).toMatchObject([{ id: 1, reason: "crashed", failCount: 1 }]);
    expect(store.finishRun.mock.calls[0]![3]).toMatchObject({ error: "Source 1 (https://site1.com/pricing): No result after 60 s" });
  });

  it("closes the run when nothing is due", async () => {
    claim([]);
    expect(await runTick(db, vi.fn())).toBe("succeeded");
    expect(store.finishRun).toHaveBeenCalledExactlyOnceWith(db, 5, "succeeded", expect.objectContaining({ claimed: 0, error: null }));
  });

  it.each([
    ["the claim fails", () => store.claimDueSources.mockRejectedValue(new Error("Neon is down"))],
    ["the results can't be saved", () => { claim([1]); store.saveUnchanged.mockRejectedValue(new Error("Neon is down")); }],
  ])("marks the run as failed and reports the error when %s", async (_name, arrange) => {
    arrange();
    const check = async (): Promise<CheckResult> => ({ status: "unchanged", etag: null, lastModified: null, subrequests: 1, isRobotsAllowed: false });
    await expect(runTick(db, check)).rejects.toThrow("Neon is down");
    expect(store.finishRun).toHaveBeenCalledExactlyOnceWith(db, 5, "failed", expect.objectContaining({ error: "Neon is down" }));
  });

  // Drizzle puts the whole query in the message and the reason in the cause.
  it("records why a query failed, not only the query", async () => {
    const query = `Failed query: ${"x".repeat(2_000)}`;
    store.claimDueSources.mockRejectedValue(new Error(query, { cause: new Error("Compute time quota exceeded") }));
    await expect(runTick(db, vi.fn())).rejects.toThrow("Failed query");

    const { error } = store.finishRun.mock.calls[0]![3];
    expect(error).toMatch(/^Compute time quota exceeded: Failed query/);
    expect(error).toHaveLength(1_000);
  });
});
