import { describe, expect, it, vi } from "vitest";
import type { FetchFn } from "./fetch.ts";
import { checkRobots, isAllowed } from "./robots.ts";

const PAGE = "https://acme.com/pricing";
const file = (...lines: string[]) => lines.join("\n");

describe("isAllowed: which group counts", () => {
  it.each<[string, boolean, string]>([
    ["an empty file", true, ""],
    ["an HTML page instead of a file", true, "<!doctype html><p>Disallow: nothing</p>"],
    ["a rule for everyone", false, file("User-agent: *", "Disallow: /")],
    ["a rule for another bot", true, file("User-agent: GPTBot", "Disallow: /")],
    ["our own group", false, file("User-agent: *", "Allow: /", "", "User-agent: VerishiftBot", "Disallow: /")],
    ["our own group before everyone's", true, file("User-agent: verishiftbot", "Allow: /", "User-agent: *", "Disallow: /")],
    ["our own empty group", true, file("User-agent: *", "Disallow: /", "User-agent: VerishiftBot", "Disallow:")],
    ["our name with a version", false, file("User-agent: VerishiftBot/0.1", "Disallow: /")],
    ["a longer name that starts like ours", true, file("User-agent: VerishiftBot-News", "Disallow: /")],
    ["names in a row", false, file("User-agent: VerishiftBot", "User-agent: GPTBot", "Disallow: /")],
    ["names in a row with a crawl delay between them", false, file("User-agent: *", "Crawl-delay: 5", "User-agent: GPTBot", "Disallow: /")],
    ["two groups for us", false, file("User-agent: VerishiftBot", "Disallow: /a", "User-agent: X", "Allow: /", "User-agent: VerishiftBot", "Disallow: /pricing")],
    ["a rule before any name", true, file("Disallow: /", "User-agent: *", "Disallow: /admin")],
  ])("%s: allowed = %s", (_name, allowed, robotsTxt) => {
    expect(isAllowed(robotsTxt, PAGE)).toBe(allowed);
  });
});

describe("isAllowed: which rule counts", () => {
  const allowed = (rules: string[], path = "/pricing") => isAllowed(file("User-agent: *", ...rules), `https://acme.com${path}`);

  it.each<[string, boolean, string[], string?]>([
    ["the start of the path", false, ["Disallow: /pri"]],
    ["another path", true, ["Disallow: /prices"]],
    ["the longest rule", true, ["Disallow: /", "Allow: /pricing"]],
    ["the longest rule in any order", false, ["Disallow: /pricing", "Allow: /p"]],
    ["Allow on a tie", true, ["Disallow: /pricing", "Allow: /pricing"]],
    ["Allow on a tie in any order", true, ["Allow: /pricing", "Disallow: /pricing"]],
    ["a wildcard", false, ["Disallow: /*/pricing"], "/en/pricing"],
    ["a wildcard that finds nothing", true, ["Disallow: /*/pricing"]],
    ["several wildcards in order", false, ["Disallow: /*a*b*c"], "/xaxbxc"],
    ["several wildcards out of order", true, ["Disallow: /*a*b*c"], "/xcxbxa"],
    ["an end that matches", false, ["Disallow: /pricing$"]],
    ["an end with more behind it", true, ["Disallow: /pricing$"], "/pricing/team"],
    ["an end behind a wildcard", false, ["Disallow: /*.html$"], "/a.html/b.html"],
    ["an end that would use the same letters twice", true, ["Disallow: /aba*ba$"], "/aba"],
    ["only the root", true, ["Disallow: /$"]],
    ["the query", false, ["Disallow: /*?plan="], "/pricing?plan=pro"],
    ["other letter case in the path", true, ["Disallow: /Pricing"]],
    ["other letter case in the key", false, ["DISALLOW : /pricing"]],
    ["a comment", false, ["Disallow: /pricing # not for bots"]],
    ["only a comment", true, ["Disallow: # nothing"]],
    ["letters that are written plainly", false, ["Disallow: /цени"], "/%d1%86%d0%b5%d0%bd%d0%b8"],
    ["letters that are encoded without need", false, ["Disallow: /%70ricing"]],
    ["an encoded slash, which is not a slash", true, ["Disallow: /a/b"], "/a%2Fb"],
  ])("%s: allowed = %s", (_name, expected, rules, path) => {
    expect(allowed(rules, path)).toBe(expected);
  });

  it.each(["\r\n", "\r"])("reads files with other line ends and a byte order mark", (lineEnd) => {
    expect(isAllowed(`\uFEFFUser-agent: *${lineEnd}Disallow: /`, PAGE)).toBe(false);
  });

  it("stays fast on a hostile file", () => {
    const hostile = [`Disallow: /${"*a".repeat(500_000)}`, `Disallow: ${" ".repeat(500_000)}x`, "%".repeat(500_000)];
    const started = performance.now();
    expect(allowed(hostile, `/${"a".repeat(2_000)}`)).toBe(true);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe("checkRobots", () => {
  const ask = async (...responses: (Response | Error)[]) => {
    const fetch = vi.fn<FetchFn>(async () => {
      const response = responses.shift()!;
      if (response instanceof Error) throw response;
      return response;
    });
    return { ...(await checkRobots("https://acme.com/en/pricing?x=1", { fetch })), fetch };
  };
  const redirect = (location: string) => new Response(null, { status: 301, headers: { Location: location } });

  it("asks at the root of the site for plain text", async () => {
    const { answer, subrequests, fetch } = await ask(new Response("User-agent: *\nDisallow: /en/"));
    expect({ answer, subrequests }).toEqual({ answer: "disallowed", subrequests: 1 });
    expect(fetch.mock.calls[0]![0]).toBe("https://acme.com/robots.txt");
    expect(new Headers(fetch.mock.calls[0]![1].headers).get("Accept")).toBe("text/plain");
  });

  it.each<[string, string, Response | Error]>([
    ["allowed", "a file without rules for us", new Response("User-agent: GPTBot\nDisallow: /")],
    ["allowed", "a missing file", new Response("", { status: 404 })],
    ["allowed", "a file nobody may read", new Response("", { status: 403 })],
    ["unknown", "too many requests", new Response("", { status: 429 })],
    ["unknown", "a server error", new Response("", { status: 500 })],
    ["unknown", "no answer", new Error("connection lost")],
  ])("is %s on %s", async (answer, _name, response) => {
    expect((await ask(response)).answer).toBe(answer);
  });

  it("follows a redirect to another domain, but never to an internal address", async () => {
    const file = new Response("User-agent: *\nDisallow: /");
    expect(await ask(redirect("https://cdn.example.net/robots.txt"), file)).toMatchObject({ answer: "disallowed", subrequests: 2 });
    expect(await ask(redirect("http://127.0.0.1/robots.txt"))).toMatchObject({ answer: "unknown", subrequests: 1 });
  });
});
