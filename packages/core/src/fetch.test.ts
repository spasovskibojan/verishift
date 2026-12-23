import { describe, expect, it, vi } from "vitest";
import { fetchPage, type FetchFn } from "./fetch.ts";

const SOURCE = "https://example.com/pricing";
const HTML = "<h1>Pro</h1><p>$20 per month</p>";

const page = (body: BodyInit | null = HTML, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8", ...headers } });

const redirect = (location: string, status = 302) =>
  new Response(null, { status, headers: { Location: location } });

function fakeFetch(...responses: Response[]) {
  return vi.fn<FetchFn>(async () => {
    const response = responses.shift();
    if (!response) throw new Error("unexpected request");
    return response;
  });
}

const requestedUrls = (fetch: ReturnType<typeof fakeFetch>) => fetch.mock.calls.map(([url]) => url);
const sentHeaders = (fetch: ReturnType<typeof fakeFetch>) => new Headers(fetch.mock.calls[0]?.[1].headers);

function endlessBody(chunk: Uint8Array<ArrayBuffer>, onCancel: () => void) {
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull: (controller) => controller.enqueue(chunk),
    cancel: onCancel,
  });
}

describe("fetchPage: responses", () => {
  it("returns the page with its validators", async () => {
    const fetch = fakeFetch(page(HTML, { ETag: '"v1"', "Last-Modified": "Mon, 21 Dec 2026 10:00:00 GMT" }));

    expect(await fetchPage(SOURCE, { fetch })).toEqual({
      status: "ok",
      url: SOURCE,
      html: HTML,
      etag: '"v1"',
      lastModified: "Mon, 21 Dec 2026 10:00:00 GMT",
      subrequests: 1,
    });
  });

  it("identifies itself and never lets fetch follow redirects", async () => {
    const fetch = fakeFetch(page());
    await fetchPage(SOURCE, { fetch });

    expect(sentHeaders(fetch).get("User-Agent")).toMatch(/^VerishiftBot\/\S+ \(\+https:\/\/.+\/docs\/bot\.md\)$/);
    expect(fetch.mock.calls[0]?.[1].redirect).toBe("manual");
  });

  it("always asks for English, so a page can't switch language between checks", async () => {
    const fetch = fakeFetch(page());
    await fetchPage(SOURCE, { fetch });

    expect(sentHeaders(fetch).get("Accept-Language")).toBe("en");
  });

  it("sends the validators and returns not_modified on 304", async () => {
    const fetch = fakeFetch(new Response(null, { status: 304 }));
    const result = await fetchPage(SOURCE, { fetch, etag: '"v1"', lastModified: "yesterday" });

    expect(result).toEqual({ status: "not_modified", subrequests: 1 });
    expect(sentHeaders(fetch).get("If-None-Match")).toBe('"v1"');
    expect(sentHeaders(fetch).get("If-Modified-Since")).toBe("yesterday");
  });

  it("sends no conditional headers without validators, so a 304 is an error", async () => {
    const fetch = fakeFetch(new Response(null, { status: 304 }));
    const result = await fetchPage(SOURCE, { fetch, etag: null });

    expect(result).toMatchObject({ status: "http_error", httpStatus: 304 });
    expect(sentHeaders(fetch).has("If-None-Match")).toBe(false);
    expect(sentHeaders(fetch).has("If-Modified-Since")).toBe(false);
  });

  it.each([
    ["120", 120],
    [new Date(Date.now() - 60_000).toUTCString(), 0],
    ["soon", null],
    [null, null],
  ])("reads Retry-After %s as %s", async (header, retryAfterSeconds) => {
    const headers: Record<string, string> = header === null ? {} : { "Retry-After": header };
    const fetch = fakeFetch(new Response("slow down", { status: 429, headers }));

    expect(await fetchPage(SOURCE, { fetch })).toEqual({
      status: "http_error",
      httpStatus: 429,
      retryAfterSeconds,
      subrequests: 1,
    });
  });

  it.each(["application/json", "application/xhtml+xml", "text/htmlx"])("rejects %s", async (contentType) => {
    const fetch = fakeFetch(page("{}", { "Content-Type": contentType }));
    expect(await fetchPage(SOURCE, { fetch })).toMatchObject({ status: "not_html", contentType });
  });

  it("decodes the charset from the header", async () => {
    const latin1 = new Uint8Array([0xa3, 0x32, 0x30]);
    const fetch = fakeFetch(page(latin1, { "Content-Type": "Text/HTML; charset=ISO-8859-1" }));
    expect(await fetchPage(SOURCE, { fetch })).toMatchObject({ status: "ok", html: "£20" });
  });

  it("falls back to UTF-8 for an unknown charset", async () => {
    const fetch = fakeFetch(page("€20", { "Content-Type": "text/html; charset=nonsense" }));
    expect(await fetchPage(SOURCE, { fetch })).toMatchObject({ status: "ok", html: "€20" });
  });

  it("joins a character split across two chunks", async () => {
    const [first, ...rest] = new TextEncoder().encode("€20");
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([first!]));
        controller.enqueue(new Uint8Array(rest));
        controller.close();
      },
    });
    expect(await fetchPage(SOURCE, { fetch: fakeFetch(page(body)) })).toMatchObject({ html: "€20" });
  });

  it("returns network_error when the connection fails", async () => {
    const fetch = vi.fn<FetchFn>().mockRejectedValue(new TypeError("connection refused"));
    expect(await fetchPage(SOURCE, { fetch })).toEqual({
      status: "network_error",
      message: "connection refused",
      subrequests: 1,
    });
  });
});

describe("fetchPage: redirects", () => {
  it.each([301, 302, 303, 307, 308])("follows %i on the same parent domain", async (status) => {
    const fetch = fakeFetch(redirect("https://www.example.com/plans", status), page());
    const result = await fetchPage(SOURCE, { fetch });

    expect(result).toMatchObject({ status: "ok", url: "https://www.example.com/plans", subrequests: 2 });
  });

  it("resolves relative locations against the current hop", async () => {
    const fetch = fakeFetch(redirect("https://www.example.com/a/b"), redirect("../plans"), page());
    await fetchPage(SOURCE, { fetch });

    expect(requestedUrls(fetch)).toEqual([SOURCE, "https://www.example.com/a/b", "https://www.example.com/plans"]);
  });

  it("reports a cross-domain redirect without requesting it", async () => {
    const fetch = fakeFetch(redirect("https://other.com/pricing"));
    expect(await fetchPage(SOURCE, { fetch })).toEqual({
      status: "redirected",
      location: "https://other.com/pricing",
      subrequests: 1,
    });
  });

  it("compares with the source domain, not a lookalike", async () => {
    const fetch = fakeFetch(redirect("https://example.com.evil.com/"));
    expect(await fetchPage(SOURCE, { fetch })).toMatchObject({ status: "redirected" });
  });

  it.each([
    ["http://169.254.169.254/latest/meta-data/", "ip_literal"],
    ["http://2130706433/", "ip_literal"],
    ["http://localhost/", "internal_host"],
    ["//127.0.0.1/", "ip_literal"],
    ["https://example.com:8080/", "port"],
    ["file:///etc/passwd", "scheme"],
    ["https://", "invalid_url"],
  ])("blocks a redirect to %s without requesting it", async (location, reason) => {
    const fetch = fakeFetch(redirect(location));
    expect(await fetchPage(SOURCE, { fetch })).toEqual({ status: "blocked", reason, subrequests: 1 });
  });

  it("checks every hop, not only the first", async () => {
    const fetch = fakeFetch(redirect("/a"), redirect("/b"), redirect("http://10.0.0.1/"));
    expect(await fetchPage(SOURCE, { fetch })).toEqual({
      status: "blocked",
      reason: "ip_literal",
      subrequests: 3,
    });
  });

  it("blocks a bad source URL before any request", async () => {
    const fetch = fakeFetch();
    expect(await fetchPage("http://127.0.0.1/", { fetch })).toEqual({
      status: "blocked",
      reason: "ip_literal",
      subrequests: 0,
    });
  });

  it("accepts 5 redirects and stops at the 6th", async () => {
    const hops = (count: number) => Array.from({ length: count }, (_, i) => redirect(`/${i}`));

    expect(await fetchPage(SOURCE, { fetch: fakeFetch(...hops(5), page()) })).toMatchObject({
      status: "ok",
      subrequests: 6,
    });
    expect(await fetchPage(SOURCE, { fetch: fakeFetch(...hops(6), page()) })).toEqual({
      status: "too_many_redirects",
      subrequests: 6,
    });
  });

  it("treats a redirect without a Location as an error", async () => {
    const fetch = fakeFetch(new Response(null, { status: 302 }));
    expect(await fetchPage(SOURCE, { fetch })).toMatchObject({ status: "http_error", httpStatus: 302 });
  });
});

describe("fetchPage: limits", () => {
  it("stops an oversize body that has no Content-Length and cancels it", async () => {
    const onCancel = vi.fn();
    const response = page(endlessBody(new Uint8Array(64 * 1024), onCancel));
    expect(response.headers.has("Content-Length")).toBe(false);

    expect(await fetchPage(SOURCE, { fetch: fakeFetch(response) })).toEqual({
      status: "too_large",
      subrequests: 1,
    });
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("accepts a body of exactly maxBytes and rejects one byte more", async () => {
    const options = { maxBytes: 10 };
    expect(await fetchPage(SOURCE, { ...options, fetch: fakeFetch(page("a".repeat(10))) })).toMatchObject({ status: "ok" });
    expect(await fetchPage(SOURCE, { ...options, fetch: fakeFetch(page("a".repeat(11))) })).toMatchObject({ status: "too_large" });
  });

  it("times out when the server never answers", async () => {
    const fetch: FetchFn = (_url, { signal }) =>
      new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));
    expect(await fetchPage(SOURCE, { fetch, timeoutMs: 20 })).toEqual({ status: "timeout", subrequests: 1 });
  });

  it("times out when the body stalls and cancels it", async () => {
    const onCancel = vi.fn();
    const stalled = new ReadableStream({
      start: (controller) => controller.enqueue(new TextEncoder().encode("<h1>")),
      cancel: onCancel,
    });
    expect(await fetchPage(SOURCE, { fetch: fakeFetch(page(stalled)), timeoutMs: 20 })).toEqual({
      status: "timeout",
      subrequests: 1,
    });
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("uses one timeout for the whole redirect chain", async () => {
    const fetch: FetchFn = async (_url, { signal }) => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      signal?.throwIfAborted();
      return redirect("/next");
    };
    expect(await fetchPage(SOURCE, { fetch, timeoutMs: 100 })).toEqual({ status: "timeout", subrequests: 2 });
  });
});
