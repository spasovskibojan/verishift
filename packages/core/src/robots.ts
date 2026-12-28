import { type FetchFn, fetchPage } from "./fetch.ts";

const PRODUCT_TOKEN = "verishiftbot";
const UNRESERVED = /[A-Za-z0-9\-._~]/;

export type RobotsAnswer = "allowed" | "disallowed" | "unknown";

// Asks the site whether we may read a page. "unknown" means that the last answer still counts.
export async function checkRobots(
  pageUrl: string,
  { fetch, timeoutMs }: { fetch: FetchFn; timeoutMs?: number },
): Promise<{ answer: RobotsAnswer; subrequests: number }> {
  const robotsUrl = new URL("/robots.txt", pageUrl).href;
  const file = await fetchPage(robotsUrl, { fetch, purpose: "robots", timeoutMs });
  const { subrequests } = file;

  if (file.status === "ok") {
    return { answer: isAllowed(file.html, pageUrl) ? "allowed" : "disallowed", subrequests };
  }
  // RFC 9309: a missing file has no rules, but 429 only says "not now".
  const isMissing =
    file.status === "http_error" && file.httpStatus >= 400 && file.httpStatus < 500 && file.httpStatus !== 429;
  return { answer: isMissing ? "allowed" : "unknown", subrequests };
}

interface Rule {
  isAllow: boolean;
  pattern: string;
}

// The longest matching rule wins, and Allow wins a tie.
export function isAllowed(robotsTxt: string, pageUrl: string): boolean {
  const { pathname, search } = new URL(pageUrl);
  const path = normalizeEncoding(pathname + search);

  let winner: Rule | null = null;
  for (const rule of rulesForUs(robotsTxt)) {
    if (!matches(rule.pattern, path)) continue;
    const isStronger =
      !winner || rule.pattern.length > winner.pattern.length || (rule.pattern.length === winner.pattern.length && rule.isAllow);
    if (isStronger) winner = rule;
  }
  return winner?.isAllow ?? true;
}

// Rules for our own name replace the rules for "*", also when our group is empty.
function rulesForUs(robotsTxt: string): Rule[] {
  const own: Rule[] = [];
  const everyone: Rule[] = [];
  let hasOwnGroup = false;
  let groups: Rule[][] = [];
  let isReadingNames = false;

  for (const line of robotsTxt.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const [key, value] = parseLine(line);

    if (key === "user-agent") {
      // Names in a row share the rules below them.
      if (!isReadingNames) groups = [];
      isReadingNames = true;
      const name = /^[a-z_-]+|^\*/.exec(value.toLowerCase())?.[0];
      if (name === "*") groups.push(everyone);
      if (name === PRODUCT_TOKEN) {
        groups.push(own);
        hasOwnGroup = true;
      }
    } else if (key === "allow" || key === "disallow") {
      isReadingNames = false;
      if (value === "") continue;
      const rule = { isAllow: key === "allow", pattern: normalizeEncoding(value) };
      for (const group of groups) group.push(rule);
    }
  }
  return hasOwnGroup ? own : everyone;
}

function parseLine(line: string): [key: string, value: string] {
  const content = line.split("#", 1)[0]!;
  const colon = content.indexOf(":");
  if (colon === -1) return ["", ""];
  return [content.slice(0, colon).trim().toLowerCase(), content.slice(colon + 1).trim()];
}

// "*" stands for any text, and "$" at the end for the end of the path. No RegExp, so a hostile file can't make it slow.
function matches(pattern: string, path: string): boolean {
  const isAnchored = pattern.endsWith("$");
  const [start = "", ...parts] = (isAnchored ? pattern.slice(0, -1) : pattern).split("*");
  if (!path.startsWith(start)) return false;
  if (parts.length === 0) return !isAnchored || path === start;

  const end = isAnchored ? parts.pop()! : "";
  let position = start.length;
  for (const part of parts) {
    const index = path.indexOf(part, position);
    if (index === -1) return false;
    position = index + part.length;
  }
  return path.length - end.length >= position && path.endsWith(end);
}

// Makes "/ä", "/%c3%a4" and "/%C3%A4" the same.
function normalizeEncoding(path: string): string {
  return path
    .replace(/[^\x00-\x7F]+/g, (text) => encodeURIComponent(text))
    .replace(/%[0-9a-f]{2}/gi, (code) => {
      const character = String.fromCharCode(Number.parseInt(code.slice(1), 16));
      return UNRESERVED.test(character) ? character : code.toUpperCase();
    });
}
