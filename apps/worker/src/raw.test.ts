import { describe, expect, it, vi } from "vitest";
import { putRaw } from "./raw.ts";

const PAGE = { sourceId: 7, fetchedAt: new Date("2026-12-22T14:00:00Z"), html: "<p>€20</p>" };

const kvWith = (put: KVNamespace["put"]) => ({ put }) as KVNamespace;

describe("putRaw", () => {
  it("stores the page unchanged and returns its key", async () => {
    const put = vi.fn().mockResolvedValue(undefined);

    const key = await putRaw(kvWith(put), PAGE);

    expect(key).toBe("raw/7/2026-12-22T14:00:00.000Z.html");
    expect(put).toHaveBeenCalledExactlyOnceWith(key, PAGE.html);
  });

  it("fails when KV rejects the write, so no snapshot can point to a missing page", async () => {
    const put = vi.fn().mockRejectedValue(new Error("KV PUT failed: 429"));

    await expect(putRaw(kvWith(put), PAGE)).rejects.toThrow("429");
  });
});
