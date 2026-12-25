import type { ClaimedSource, HttpDatabase } from "@verishift/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckResult } from "./check.ts";
import { runTick } from "./tick.ts";

const store = vi.hoisted(() => ({
  startRun: vi.fn(),
  claimDueSources: vi.fn(),
  saveUnchanged: vi.fn(),
  saveFailures: vi.fn(),
  finishRun: vi.fn(),
}));
vi.mock("@verishift/db", () => store);

const db = {} as HttpDatabase;
const claim = (ids: number[]) => store.claimDueSources.mockResolvedValue(ids.map((id) => ({ id, lease: `lease ${id}`, candidate: null }) as ClaimedSource));

beforeEach(() => {
  vi.resetAllMocks();
  for (const method of ["log", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  store.startRun.mockResolvedValue(5);
});

describe("runTick", () => {
  it("saves every kind of result, also when one check crashes", async () => {
    claim([1, 2, 3, 4, 5, 6]);
    const results: Record<number, CheckResult> = {
      1: { status: "unchanged", etag: '"a"', lastModified: null, subrequests: 1 },
      2: { status: "baseline", subrequests: 4 },
      3: { status: "candidate", subrequests: 5 },
      4: { status: "failed", reason: "no_prices", isFetched: true, subrequests: 1 },
      5: { status: "failed", reason: "timeout", isFetched: false, subrequests: 1 },
    };
    await runTick(db, async ({ id }) => {
      if (id === 6) throw new Error("Durable Object exceeded its CPU time limit");
      return results[id]!;
    });

    expect(store.saveUnchanged).toHaveBeenCalledExactlyOnceWith(db, [{ id: 1, lease: "lease 1", etag: '"a"', lastModified: null }]);
    expect(store.saveFailures).toHaveBeenCalledExactlyOnceWith(db, [
      { id: 4, lease: "lease 4", reason: "no_prices", isCrash: false },
      { id: 5, lease: "lease 5", reason: "timeout", isCrash: false },
      { id: 6, lease: "lease 6", reason: "crashed", isCrash: true },
    ]);
    expect(store.finishRun).toHaveBeenCalledExactlyOnceWith(db, 5, "succeeded", {
      claimed: 6,
      fetched: 4,
      changed: 1,
      confirmed: 0,
      noise: 0,
      failed: 3,
      subrequests: 12,
      error: "Source 6: Durable Object exceeded its CPU time limit",
    });
  });

  it("counts confirmed changes, and candidates that turned out to be noise", async () => {
    const candidate = { contentHash: "b", canonVersion: 2 };
    const sources = [1, 2, 3, 4, 5].map((id) => ({ id, lease: "x", candidate }) as ClaimedSource);
    store.claimDueSources.mockResolvedValue(sources);
    const results: Record<number, CheckResult> = {
      1: { status: "confirmed", subrequests: 1 },
      2: { status: "unchanged", etag: null, lastModified: null, subrequests: 1 },
      3: { status: "candidate", subrequests: 1 },
      4: { status: "unstable", subrequests: 1 },
      5: { status: "failed", reason: "timeout", isFetched: false, subrequests: 1 },
    };
    await runTick(db, async ({ id }) => results[id]!);
    expect(store.finishRun.mock.calls[0]![3]).toMatchObject({ confirmed: 1, noise: 3, changed: 1, failed: 1 });
  });

  it("marks the run as failed when crashes left no page checked", async () => {
    claim([1, 2]);
    await runTick(db, async ({ id }) => {
      if (id === 1) throw new Error("KV PUT failed: 429");
      return { status: "failed", reason: "timeout", isFetched: false, subrequests: 1 };
    });
    expect(store.finishRun).toHaveBeenCalledExactlyOnceWith(db, 5, "failed", expect.objectContaining({ fetched: 0, failed: 2 }));
  });

  it("doesn't blame the run when the pages themselves fail", async () => {
    claim([1]);
    await runTick(db, async () => ({ status: "failed", reason: "http_500", isFetched: false, subrequests: 1 }));
    expect(store.finishRun).toHaveBeenCalledExactlyOnceWith(db, 5, "succeeded", expect.objectContaining({ failed: 1 }));
  });

  it("closes the run when nothing is due", async () => {
    claim([]);
    await runTick(db, vi.fn());
    expect(store.finishRun).toHaveBeenCalledExactlyOnceWith(db, 5, "succeeded", expect.objectContaining({ claimed: 0, error: null }));
  });

  it.each([
    ["the claim fails", () => store.claimDueSources.mockRejectedValue(new Error("Neon is down"))],
    ["the results can't be saved", () => { claim([1]); store.saveUnchanged.mockRejectedValue(new Error("Neon is down")); }],
  ])("marks the run as failed and reports the error when %s", async (_name, arrange) => {
    arrange();
    const check = async (): Promise<CheckResult> => ({ status: "unchanged", etag: null, lastModified: null, subrequests: 1 });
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
