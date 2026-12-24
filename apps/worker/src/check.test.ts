import { CANON_VERSION, canonicalize, fingerprint } from "@verishift/core";
import type { ClaimedSource, HttpDatabase } from "@verishift/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkSource } from "./check.ts";

const store = vi.hoisted(() => ({ hasRawPage: vi.fn(), saveVersion: vi.fn() }));
vi.mock("@verishift/db", () => store);

const filler = "<p>We help small teams answer customer emails faster, in every language they need.</p>".repeat(3);
const HTML = `<h1>Pricing</h1><p>Pro is $20 a month.</p>${filler}`;
const hashOf = async (html: string) => (await fingerprint(canonicalize(html))).contentHash;

const kv = { put: vi.fn(), delete: vi.fn() };
const db = {} as HttpDatabase;

const source = (fields: Partial<ClaimedSource> = {}): ClaimedSource => ({
  id: 7,
  url: "https://acme.com/pricing",
  etag: '"old"',
  lastModified: null,
  baseline: { contentHash: "other", canonVersion: CANON_VERSION },
  hasOpenCandidate: false,
  ...fields,
});

const html = (body: string, headers = {}) =>
  new Response(body, { headers: { "Content-Type": "text/html", ETag: '"new"', ...headers } });

const check = async (claimed: ClaimedSource, response: Response) => {
  const fetch = vi.fn().mockResolvedValue(response);
  const result = await checkSource(claimed, { db, raw: kv as unknown as KVNamespace, fetch });
  return { result, sentEtag: fetch.mock.calls[0]![1].headers["If-None-Match"] as string | undefined };
};

beforeEach(() => {
  vi.resetAllMocks();
  store.hasRawPage.mockResolvedValue(false);
  store.saveVersion.mockResolvedValue([]);
});

const expectNothingWritten = () => {
  expect(store.saveVersion).not.toHaveBeenCalled();
  expect(kv.put).not.toHaveBeenCalled();
};

describe("checkSource: unchanged pages write nothing", () => {
  it("on a 304, and keeps the old validators", async () => {
    const { result } = await check(source(), new Response(null, { status: 304 }));
    expect(result).toEqual({ status: "unchanged", etag: '"old"', lastModified: null, subrequests: 1 });
    expectNothingWritten();
  });

  it("on the same content, and returns the new validators", async () => {
    const baseline = { contentHash: await hashOf(HTML), canonVersion: CANON_VERSION };
    const { result } = await check(source({ baseline }), html(HTML));
    expect(result).toEqual({ status: "unchanged", etag: '"new"', lastModified: null, subrequests: 1 });
    expectNothingWritten();
  });
});

describe("checkSource: validators", () => {
  it("sends them for a baseline of the current cleaner", async () => {
    expect((await check(source(), html(HTML))).sentEtag).toBe('"old"');
  });

  it.each([
    ["a candidate is open", { hasOpenCandidate: true }],
    ["the baseline comes from another cleaner version", { baseline: { contentHash: "x", canonVersion: CANON_VERSION - 1 } }],
    ["there is no baseline", { baseline: null }],
  ])("doesn't send them when %s", async (_name, fields) => {
    expect((await check(source(fields), html(HTML))).sentEtag).toBeUndefined();
  });
});

describe("checkSource: new versions", () => {
  it("saves the first version as the baseline", async () => {
    const { result } = await check(source({ baseline: null }), html(HTML));

    expect(result).toEqual({ status: "baseline", subrequests: 4 });
    const key = expect.stringMatching(/^raw\/7\/.+\.html$/);
    expect(kv.put).toHaveBeenCalledExactlyOnceWith(key, HTML);
    expect(store.saveVersion).toHaveBeenCalledExactlyOnceWith(
      db,
      expect.objectContaining({
        sourceId: 7,
        canonVersion: CANON_VERSION,
        contentHash: await hashOf(HTML),
        rawKey: key,
        etag: '"new"',
        blocks: canonicalize(HTML),
      }),
    );
  });

  it("reports a change and deletes the pages nobody needs any more", async () => {
    store.saveVersion.mockResolvedValue(["raw/7/old.html"]);
    const { result } = await check(source(), html(HTML));
    expect(result).toEqual({ status: "changed", subrequests: 5 });
    expect(kv.delete).toHaveBeenCalledExactlyOnceWith("raw/7/old.html");
  });

  it("saves the same content again for a new cleaner version", async () => {
    const baseline = { contentHash: await hashOf(HTML), canonVersion: CANON_VERSION - 1 };
    expect((await check(source({ baseline }), html(HTML))).result.status).toBe("changed");
    expect(store.saveVersion).toHaveBeenCalledOnce();
  });

  it("doesn't store a page twice", async () => {
    store.hasRawPage.mockResolvedValue(true);
    await check(source(), html(HTML));
    expect(kv.put).not.toHaveBeenCalled();
    expect(store.saveVersion).toHaveBeenCalledWith(db, expect.objectContaining({ rawKey: null }));
  });

  it("saves no version when the page can't be stored", async () => {
    kv.put.mockRejectedValue(new Error("KV PUT failed: 429"));
    await expect(check(source(), html(HTML))).rejects.toThrow("429");
    expect(store.saveVersion).not.toHaveBeenCalled();
  });

  it("still succeeds when an old page can't be deleted", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    store.saveVersion.mockResolvedValue(["raw/7/old.html"]);
    kv.delete.mockRejectedValue(new Error("KV DELETE failed"));
    expect((await check(source(), html(HTML))).result.status).toBe("changed");
  });
});

describe("checkSource: failures write nothing", () => {
  it.each<[string, boolean, Response]>([
    ["no_prices", true, html(`<h1>Pricing</h1><p>Contact sales</p>${filler}`)],
    ["too_short", true, html("<p>$20</p>")],
    ["http_500", false, new Response("", { status: 500 })],
    ["not_html", false, html("{}", { "Content-Type": "application/json" })],
    ["redirected: https://other.com/", false, new Response(null, { status: 301, headers: { Location: "https://other.com/" } })],
    ["blocked_url: ip_literal", false, new Response(null, { status: 302, headers: { Location: "http://127.0.0.1/" } })],
  ])("%s", async (reason, isFetched, response) => {
    const { result } = await check(source(), response);
    expect(result).toEqual({ status: "failed", reason, isFetched, subrequests: 1 });
    expectNothingWritten();
  });
});
