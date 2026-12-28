import { checkUrl, type GuardReason } from "./guard.ts";

const USER_AGENT =
  "VerishiftBot/0.1 (+https://github.com/spasovskibojan/verishift/blob/main/docs/bot.md)";
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface FetchPageOptions {
  fetch: FetchFn;
  // A robots.txt may have any content type and may live on another domain.
  purpose?: "page" | "robots";
  // Validators from the previous fetch. Leave both out to force a full download.
  etag?: string | null;
  lastModified?: string | null;
  // Asked before a redirect is followed, so a site can forbid the new address too.
  mayFollow?: (url: string) => Promise<boolean>;
  timeoutMs?: number;
  maxBytes?: number;
}

type FetchOutcome =
  | { status: "ok"; url: string; html: string; etag: string | null; lastModified: string | null }
  | { status: "not_modified" }
  | { status: "redirected"; location: string }
  | { status: "redirect_forbidden" }
  | { status: "too_many_redirects" }
  | { status: "blocked"; reason: GuardReason }
  | { status: "http_error"; httpStatus: number; retryAfterSeconds: number | null }
  | { status: "not_html"; contentType: string | null }
  | { status: "too_large" }
  | { status: "timeout" }
  | { status: "network_error"; message: string };

export type FetchPageResult = FetchOutcome & { subrequests: number };

export async function fetchPage(
  sourceUrl: string,
  options: FetchPageOptions,
): Promise<FetchPageResult> {
  // workerd throws "Illegal invocation" when fetch is called as a method of another object.
  const { fetch, mayFollow, timeoutMs = DEFAULT_TIMEOUT_MS, maxBytes = DEFAULT_MAX_BYTES } = options;
  const headers = requestHeaders(options);
  const signal = AbortSignal.timeout(timeoutMs);
  let subrequests = 0;

  const run = async (): Promise<FetchOutcome> => {
    const source = checkUrl(sourceUrl);
    if (!source.ok) return { status: "blocked", reason: source.reason };

    let current = source.url;
    while (true) {
      subrequests++;
      const response = await fetch(current.href, { headers, redirect: "manual", signal });

      const location = redirectLocation(response);
      if (location === null) return await readPage(response, current.href, options, maxBytes, signal);
      discardBody(response);

      const next = resolveRedirect(location, current);
      if (!next.ok) return { status: "blocked", reason: next.reason };
      if (options.purpose !== "robots" && parentDomain(next.url) !== parentDomain(source.url)) {
        return { status: "redirected", location: next.url.href };
      }
      if (subrequests > MAX_REDIRECTS) return { status: "too_many_redirects" };
      if (mayFollow && !(await mayFollow(next.url.href))) return { status: "redirect_forbidden" };
      current = next.url;
    }
  };

  try {
    return { ...(await run()), subrequests };
  } catch (error) {
    if (signal.aborted) return { status: "timeout", subrequests };
    const message = error instanceof Error ? error.message : String(error);
    return { status: "network_error", message, subrequests };
  }
}

function requestHeaders({ purpose, etag, lastModified }: FetchPageOptions): Record<string, string> {
  return {
    "User-Agent": USER_AGENT,
    Accept: purpose === "robots" ? "text/plain" : "text/html",
    "Accept-Language": "en",
    ...(etag ? { "If-None-Match": etag } : {}),
    ...(lastModified ? { "If-Modified-Since": lastModified } : {}),
  };
}

function redirectLocation(response: Response): string | null {
  return REDIRECT_STATUSES.has(response.status) ? response.headers.get("Location") : null;
}

function resolveRedirect(location: string, base: URL) {
  return checkUrl(URL.canParse(location, base.href) ? new URL(location, base).href : location);
}

function parentDomain(url: URL): string {
  return url.hostname.split(".").slice(-2).join(".");
}

async function readPage(
  response: Response,
  url: string,
  { purpose, etag, lastModified }: FetchPageOptions,
  maxBytes: number,
  signal: AbortSignal,
): Promise<FetchOutcome> {
  const isConditional = Boolean(etag || lastModified);
  if (response.status === 304 && isConditional) return { status: "not_modified" };

  if (!response.ok) {
    discardBody(response);
    return {
      status: "http_error",
      httpStatus: response.status,
      retryAfterSeconds: retryAfterSeconds(response.headers.get("Retry-After")),
    };
  }

  const contentType = response.headers.get("Content-Type");
  const isHtml = contentType?.split(";")[0]?.trim().toLowerCase() === "text/html";
  if (purpose !== "robots" && !isHtml) {
    discardBody(response);
    return { status: "not_html", contentType };
  }

  const html = await readText(response, decoderFor(contentType ?? ""), maxBytes, signal);
  if (html === null) return { status: "too_large" };

  return {
    status: "ok",
    url,
    html,
    etag: response.headers.get("ETag"),
    lastModified: response.headers.get("Last-Modified"),
  };
}

// Counts decoded bytes, so a small compressed response can't expand past the limit.
async function readText(
  response: Response,
  decoder: TextDecoder,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string | null> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });

  try {
    let bytes = 0;
    let text = "";
    while (true) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return text + decoder.decode();

      bytes += value.byteLength;
      if (bytes > maxBytes) {
        cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

function decoderFor(contentType: string): TextDecoder {
  const charset = /charset=["']?([^"';\s]+)/i.exec(contentType)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset);
  } catch {
    return new TextDecoder();
  }
}

// Retry-After is either a number of seconds or an HTTP date.
function retryAfterSeconds(header: string | null): number | null {
  if (header === null) return null;
  if (/^\d+$/.test(header)) return Number(header);
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

// An unread body keeps its connection open.
function discardBody(response: Response): void {
  void response.body?.cancel().catch(() => {});
}
