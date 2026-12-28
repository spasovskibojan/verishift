import { CANON_VERSION, canonicalize, fingerprint } from "@verishift/core";
import type { ClaimedSource, HttpDatabase } from "@verishift/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkSource } from "./check.ts";
import type { Failure } from "./state.ts";

const store = vi.hoisted(() => ({
  hasRawPage: vi.fn(),
  replaceBaseline: vi.fn(),
  saveUnstable: vi.fn(),
  saveVersion: vi.fn(),
}));
vi.mock("@verishift/db", () => store);

const filler = "<p>We help small teams answer customer emails faster, in every language they need.</p>".repeat(3);
const HTML = `<h1>Pricing</h1><p>Pro is $20 a month.</p>${filler}`;
const hashOf = async (html: string) => (await fingerprint(canonicalize(html))).contentHash;

const kv = { get: vi.fn(), put: vi.fn(), delete: vi.fn() };
const db = {} as HttpDatabase;

const source = (fields: Partial<ClaimedSource> = {}): ClaimedSource => ({
  id: 7,
  url: "https://acme.com/pricing",
  lease: "2026-12-25 10:10:00.123456+00",
  etag: '"old"',
  lastModified: null,
  baseline: { id: 1, contentHash: "other", canonVersion: CANON_VERSION, rawKey: "raw/7/baseline.html", blockHashes: ["old"] },
  candidate: null,
  candidateStreak: 0,
  failCount: 0,
  isRobotsCheckDue: false,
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
  store.saveVersion.mockResolvedValue({ isSaved: true, staleKeys: [] });
  kv.get.mockResolvedValue(HTML);
});

const expectNothingWritten = () => {
  expect(store.saveVersion).not.toHaveBeenCalled();
  expect(store.saveUnstable).not.toHaveBeenCalled();
  expect(kv.put).not.toHaveBeenCalled();
};

describe("checkSource: unchanged pages write nothing", () => {
  it("on a 304, and keeps the old validators", async () => {
    const { result } = await check(source(), new Response(null, { status: 304 }));
    expect(result).toEqual({ status: "unchanged", etag: '"old"', lastModified: null, subrequests: 1, isRobotsAllowed: false });
    expectNothingWritten();
  });

  it("on the same content, and returns the new validators", async () => {
    const baseline = { ...source().baseline!, contentHash: await hashOf(HTML) };
    const { result } = await check(source({ baseline }), html(HTML));
    expect(result).toEqual({ status: "unchanged", etag: '"new"', lastModified: null, subrequests: 1, isRobotsAllowed: false });
    expectNothingWritten();
  });
});

describe("checkSource: validators", () => {
  it("sends them for a baseline of the current cleaner", async () => {
    expect((await check(source(), html(HTML))).sentEtag).toBe('"old"');
  });

  it.each([
    ["a candidate is open", { candidate: { contentHash: "b", canonVersion: CANON_VERSION } }],
    ["the baseline comes from another cleaner version", { baseline: { ...source().baseline!, canonVersion: CANON_VERSION - 1 } }],
    ["there is no baseline", { baseline: null }],
  ])("doesn't send them when %s", async (_name, fields) => {
    expect((await check(source(fields), html(HTML))).sentEtag).toBeUndefined();
  });
});

describe("checkSource: new versions", () => {
  it("saves the first version as the baseline", async () => {
    const { result } = await check(source({ baseline: null }), html(HTML));

    expect(result).toEqual({ status: "baseline", subrequests: 4, isRobotsAllowed: false });
    const key = expect.stringMatching(/^raw\/7\/.+\.html$/);
    expect(kv.put).toHaveBeenCalledExactlyOnceWith(key, HTML);
    expect(store.saveVersion).toHaveBeenCalledExactlyOnceWith(
      db,
      expect.objectContaining({
        sourceId: 7,
        lease: source().lease,
        outcome: "baseline",
        candidateStreak: 0,
        canonVersion: CANON_VERSION,
        contentHash: await hashOf(HTML),
        rawKey: key,
        etag: '"new"',
        blocks: canonicalize(HTML),
      }),
    );
  });

  it("saves new content as a candidate and deletes the pages nobody needs any more", async () => {
    store.saveVersion.mockResolvedValue({ isSaved: true, staleKeys: ["raw/7/old.html"] });
    const { result } = await check(source(), html(HTML));
    expect(result).toEqual({ status: "candidate", subrequests: 5, isRobotsAllowed: false });
    expect(store.saveVersion.mock.calls[0]![1]).toMatchObject({ outcome: "candidate", candidateStreak: 1 });
    expect(kv.delete).toHaveBeenCalledExactlyOnceWith("raw/7/old.html");
  });

  it("names the blocks that changed", async () => {
    const before = await fingerprint(canonicalize(HTML));
    const after = await fingerprint(canonicalize(HTML.replace("$20", "$25")));
    await check(source({ baseline: { ...source().baseline!, ...before } }), html(HTML.replace("$20", "$25")));

    const changed = [before.blockHashes, after.blockHashes].map((hashes, i) =>
      hashes.filter((hash) => ![after.blockHashes, before.blockHashes][i]!.includes(hash)),
    );
    expect(changed.map(({ length }) => length)).toEqual([1, 1]);
    expect(store.saveVersion.mock.calls[0]![1].changedBlocks).toEqual(changed.flat());
  });

  it("throws and removes its stored page when the reservation is gone", async () => {
    store.saveVersion.mockResolvedValue({ isSaved: false, staleKeys: [] });
    await expect(check(source(), html(HTML))).rejects.toThrow("reservation");
    expect(kv.delete).toHaveBeenCalledExactlyOnceWith(kv.put.mock.calls[0]![0]);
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
    store.saveVersion.mockResolvedValue({ isSaved: true, staleKeys: ["raw/7/old.html"] });
    kv.delete.mockRejectedValue(new Error("KV DELETE failed"));
    expect((await check(source(), html(HTML))).result.status).toBe("candidate");
  });
});

describe("checkSource: rechecks", () => {
  const candidateOf = async (content: string) => ({ contentHash: await hashOf(content), canonVersion: CANON_VERSION });

  it("confirms the same new content", async () => {
    const { result } = await check(source({ candidate: await candidateOf(HTML), candidateStreak: 1 }), html(HTML));
    expect(result.status).toBe("confirmed");
    expect(store.saveVersion.mock.calls[0]![1]).toMatchObject({ outcome: "confirmed", candidateStreak: 0, etag: '"new"' });
  });

  it("replaces the candidate when the page shows something else", async () => {
    const other = await candidateOf(HTML.replace("$20", "$30"));
    const { result } = await check(source({ candidate: other, candidateStreak: 1 }), html(HTML));
    expect(result.status).toBe("candidate");
    expect(store.saveVersion.mock.calls[0]![1]).toMatchObject({ outcome: "candidate", candidateStreak: 2 });
  });

  it("stores nothing of a page that changes on every check", async () => {
    const other = await candidateOf(HTML.replace("$20", "$30"));
    const claimed = source({ candidate: other, candidateStreak: 2 });
    const { result } = await check(claimed, html(HTML));
    expect(result).toEqual({ status: "unstable", subrequests: 2, isRobotsAllowed: false });
    expect(store.saveUnstable).toHaveBeenCalledExactlyOnceWith(db, claimed);
    expect(store.saveVersion).not.toHaveBeenCalled();
    expect(kv.put).not.toHaveBeenCalled();
  });

  it("leaves the candidate open when the page can't be read", async () => {
    const { result } = await check(source({ candidate: await candidateOf(HTML) }), new Response("", { status: 500 }));
    expect(result.status).toBe("failed");
    expectNothingWritten();
  });
});

describe("checkSource: a baseline of an older cleaner", () => {
  const old = () => source({ baseline: { ...source().baseline!, canonVersion: CANON_VERSION - 1 } });

  it("is cleaned again, so an unchanged page isn't a change", async () => {
    const { result } = await check(old(), html(HTML));

    expect(result).toEqual({ status: "unchanged", etag: '"new"', lastModified: null, subrequests: 3, isRobotsAllowed: false });
    expect(kv.get).toHaveBeenCalledExactlyOnceWith("raw/7/baseline.html");
    expect(store.replaceBaseline).toHaveBeenCalledExactlyOnceWith(db, {
      sourceId: 7,
      oldBaselineId: 1,
      canonVersion: CANON_VERSION,
      contentHash: await hashOf(HTML),
      blocks: canonicalize(HTML),
      blockHashes: (await fingerprint(canonicalize(HTML))).blockHashes,
    });
    expectNothingWritten();
  });

  it("still shows a real change", async () => {
    kv.get.mockResolvedValue(HTML.replace("$20", "$15"));
    const { result } = await check(old(), html(HTML));

    expect(result).toEqual({ status: "candidate", subrequests: 6, isRobotsAllowed: false });
    expect(store.replaceBaseline).toHaveBeenCalledExactlyOnceWith(
      db,
      expect.objectContaining({ contentHash: await hashOf(HTML.replace("$20", "$15")) }),
    );
    expect(store.saveVersion).toHaveBeenCalledExactlyOnceWith(db, expect.objectContaining({ contentHash: await hashOf(HTML) }));
  });

  it("stays as it is while the page can't be read", async () => {
    await check(old(), new Response("", { status: 500 }));
    expect(store.replaceBaseline).not.toHaveBeenCalled();
  });

  it("fails loudly when its HTML is gone, instead of hiding a change", async () => {
    kv.get.mockResolvedValue(null);
    await expect(check(old(), html(HTML))).rejects.toThrow("Raw page of baseline 1 is missing");
    expectNothingWritten();
  });
});

describe("checkSource: robots.txt", () => {
  const checkWith = async (robots: Response, isRobotsCheckDue = true) => {
    const fetch = vi.fn(async (url: string) => (url.endsWith("/robots.txt") ? robots : new Response(null, { status: 304 })));
    const result = await checkSource(source({ isRobotsCheckDue }), { db, raw: kv as unknown as KVNamespace, fetch });
    return { result, urls: fetch.mock.calls.map(([url]) => url) };
  };
  const page = "https://acme.com/pricing";
  const file = "https://acme.com/robots.txt";
  const forbidden = () => new Response("User-agent: VerishiftBot\nDisallow: /");

  it("never downloads a page that the site forbids", async () => {
    const { result, urls } = await checkWith(forbidden());
    expect(urls).toEqual([file]);
    expect(result).toEqual({
      status: "failed",
      failure: { kind: "forbidden", reason: "robots_disallowed", retryAfterSeconds: null },
      isFetched: false,
      isRobotsAllowed: false,
      subrequests: 1,
    });
    expectNothingWritten();
  });

  it("downloads an allowed page and counts both requests", async () => {
    const { result, urls } = await checkWith(new Response("", { status: 404 }));
    expect(urls).toEqual([file, page]);
    expect(result).toMatchObject({ status: "unchanged", isRobotsAllowed: true, subrequests: 2 });
  });

  it("keeps the last answer when the file can't be read", async () => {
    const { result, urls } = await checkWith(new Response("", { status: 500 }));
    expect(urls).toEqual([file, page]);
    expect(result).toMatchObject({ status: "unchanged", isRobotsAllowed: false });
  });

  it("isn't asked before it is due", async () => {
    expect((await checkWith(forbidden(), false)).urls).toEqual([page]);
  });
});

describe("checkSource: robots.txt after a redirect", () => {
  const checkRedirect = async (robots: Response) => {
    const answers: Record<string, Response> = {
      "https://acme.com/pricing": new Response(null, { status: 301, headers: { Location: "https://www.acme.com/private/pricing" } }),
      "https://www.acme.com/robots.txt": robots,
      "https://www.acme.com/private/pricing": new Response(null, { status: 304 }),
    };
    const fetch = vi.fn(async (url: string) => answers[url]!);
    const result = await checkSource(source(), { db, raw: kv as unknown as KVNamespace, fetch });
    return { result, urls: fetch.mock.calls.map(([url]) => url) };
  };

  it("never downloads the new address when the site forbids it", async () => {
    const { result, urls } = await checkRedirect(new Response("User-agent: *\nDisallow: /private/"));
    expect(urls).toEqual(["https://acme.com/pricing", "https://www.acme.com/robots.txt"]);
    expect(result).toEqual({
      status: "failed",
      failure: { kind: "forbidden", reason: "robots_disallowed", retryAfterSeconds: null },
      isFetched: false,
      isRobotsAllowed: false,
      subrequests: 2,
    });
    expectNothingWritten();
  });

  it("follows an allowed redirect and counts all requests", async () => {
    const { result, urls } = await checkRedirect(new Response("User-agent: *\nDisallow: /admin"));
    expect(urls.at(-1)).toBe("https://www.acme.com/private/pricing");
    expect(result).toMatchObject({ status: "unchanged", subrequests: 3 });
  });

  it("still downloads the page when the new robots.txt never answers", async () => {
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => realTimeout(ms / 50));
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      init.signal!.throwIfAborted();
      if (url === "https://acme.com/pricing") {
        return new Response(null, { status: 301, headers: { Location: "https://www.acme.com/pricing" } });
      }
      if (url === "https://www.acme.com/pricing") return new Response(null, { status: 304 });
      return new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)));
    });
    const result = await checkSource(source(), { db, raw: kv as unknown as KVNamespace, fetch });
    vi.mocked(AbortSignal.timeout).mockRestore();
    expect(result).toMatchObject({ status: "unchanged" });
  });
});

describe("checkSource: failures write nothing", () => {
  it.each<[string, Failure["kind"], boolean, Response]>([
    ["no_prices", "other", true, html(`<h1>Pricing</h1><p>Contact sales</p>${filler}`)],
    ["too_short", "other", true, html("<p>$20</p>")],
    ["http_500", "other", false, new Response("", { status: 500 })],
    ["http_403", "refused", false, new Response("", { status: 403 })],
    ["http_429", "refused", false, new Response("", { status: 429 })],
    ["not_html", "other", false, html("{}", { "Content-Type": "application/json" })],
    ["redirected: https://other.com/", "other", false, new Response(null, { status: 301, headers: { Location: "https://other.com/" } })],
    ["blocked_url: ip_literal", "other", false, new Response(null, { status: 302, headers: { Location: "http://127.0.0.1/" } })],
  ])("%s", async (reason, kind, isFetched, response) => {
    const { result } = await check(source(), response);
    expect(result).toEqual({ status: "failed", failure: { kind, reason, retryAfterSeconds: null }, isFetched, subrequests: 1, isRobotsAllowed: false });
    expectNothingWritten();
  });

  it("passes on how long the site wants us to wait", async () => {
    const { result } = await check(source(), new Response("", { status: 429, headers: { "Retry-After": "7200" } }));
    expect(result).toMatchObject({ failure: { kind: "refused", retryAfterSeconds: 7200 } });
  });

  it.each([
    ["network_error: connection lost", new Error("connection lost")],
    ["timeout", null],
  ])("tells a missing answer from a bad one: %s", async (reason, error) => {
    if (!error) vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
    const fetch = vi.fn().mockRejectedValue(error ?? new Error("aborted"));
    const result = await checkSource(source(), { db, raw: kv as unknown as KVNamespace, fetch });
    vi.restoreAllMocks();
    expect(result).toMatchObject({ status: "failed", failure: { kind: "no_answer", reason } });
  });
});
