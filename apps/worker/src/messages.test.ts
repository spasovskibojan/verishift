import type { Block } from "@verishift/core";
import type { PendingAlert, WeekSummary } from "@verishift/db";
import { describe, expect, it } from "vitest";
import { buildDigest, buildFallback, buildMessage, isNight, summaryOf } from "./messages.ts";

const block = (heading: string, ...lines: string[]): Block => ({ heading, text: lines.join("\n") });
const alert = (fields: Partial<PendingAlert> = {}): PendingAlert => ({
  id: 12,
  kind: "change",
  detail: null,
  createdAt: new Date("2026-12-26T14:30:00Z"),
  source: { company: "Acme", url: "https://acme.com/pricing", isCanary: false },
  change: null,
  ...fields,
});
const changed = (before: Block[], after: Block[]) => alert({ change: { id: 6, isJudged: false, before, after } });
const messageOf = (pending: PendingAlert) => buildMessage(pending, summaryOf(pending));
const quoteOf = ({ text, quote }: ReturnType<typeof buildMessage>) => text.slice(quote!.offset, quote!.offset + quote!.length);

describe("buildMessage: changes", () => {
  it("shows the plan, the old and the new lines, and a button to the page", () => {
    const message = messageOf(
      changed(
        [block("STARTER", "$29/ month", "Memory"), block("GROWTH", "$79/ month", "API, MCP, and CLI access")],
        [block("STARTER", "$29/ month", "Memory", "Works with Claude (MCP)"), block("GROWTH", "$79/ month", "API and CLI access")],
      ),
    );
    const quote = "STARTER\n+ Works with Claude (MCP)\n\nGROWTH\n- API, MCP, and CLI access\n+ API and CLI access";
    expect(message.text).toBe(`Acme changed its pricing page\n\n${quote}\n\nChange 6 · confirmed 26 Dec, 15:30`);
    expect(quoteOf(message)).toBe(quote);
    expect(message.button).toEqual({ label: "Open the page", url: "https://acme.com/pricing" });
  });

  it("puts prices first", () => {
    const quote = quoteOf(messageOf(changed([block("Free", "Up to 3 users"), block("Pro", "$20")], [block("Free", "Up to 5 users"), block("Pro", "$25")])));
    expect(quote).toBe("Pro\n- $20\n+ $25\n\nFree\n- Up to 3 users\n+ Up to 5 users");
  });

  it("shows the part of a long line that is different", () => {
    const line = (limit: number) => `${"Same words. ".repeat(40)}Up to ${limit} users. ${"More words. ".repeat(40)}`.trim();
    const quote = quoteOf(messageOf(changed([block("Pro", "$20", line(3))], [block("Pro", "$20", line(5))])));
    expect(quote).toContain("Up to 3 users.");
    expect(quote).toContain("Up to 5 users.");
    for (const shown of quote.split("\n")) expect(shown.length).toBeLessThanOrEqual(232);
  });

  it("never hides a changed price behind many other lines", () => {
    const plan = (price: string, name: string) => block("Pro", ...Array.from({ length: 40 }, (_, i) => `${name} feature ${i}`), price);
    const quote = quoteOf(messageOf(changed([plan("$20", "Old")], [plan("$99", "New")])));
    expect(quote).toMatch(/^Pro\n- \$20\n\+ \$99\n- Old feature 0\n\+ New feature 0\n/);
    expect(quote).toMatch(/… and 70 more lines$/);
  });

  it("puts a price that is gone first too", () => {
    const quote = quoteOf(messageOf(changed([block("Free", "Up to 3 users"), block("Pro", "$20")], [block("Free", "Up to 5 users"), block("Pro", "Contact sales")])));
    expect(quote).toMatch(/^Pro\n- \$20\n\+ Contact sales\n\nFree/);
  });

  it("puts a changed line next to its new version, also when a line was added above it", () => {
    const quote = quoteOf(messageOf(changed([block("Pro", "$20", "Client: 55 seats")], [block("Pro", "$20", "SCIM for all", "Client: 5 seats")])));
    expect(quote).toBe("Pro\n- Client: 55 seats\n+ Client: 5 seats\n+ SCIM for all");
  });

  it("shows every difference of a long line", () => {
    const line = (users: number, price: number) => `Up to ${users} users. ${"Same words. ".repeat(60)}Then $${price} per month.`;
    const quote = quoteOf(messageOf(changed([block("Pro", line(3, 20))], [block("Pro", line(5, 99))])));
    expect(quote).toMatch(/- Up to 3 users\..*\$20 per month\.\n\+ Up to 5 users\..*\$99 per month\./);
  });

  it("never shows an old price without the new one", () => {
    const names = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf"];
    const prices = (first: number) => names.map((name, index) => `${name} $${first + index}`);
    const quote = quoteOf(messageOf(changed([block("Pro", "Zulu €5", ...prices(10))], [block("Pro", ...prices(20))])));
    const shown = (sign: string) => names.filter((name) => quote.includes(`${sign} ${name} `));
    expect(shown("-")).toEqual(shown("+"));
    expect(shown("+")).toHaveLength(6);
    expect(quote).toMatch(/… and 3 more lines$/);
  });

  it("shows a price at the end of a long line with many other changes", () => {
    const line = (word: string, price: number) => `${`${word} and some words that stay the same in both. `.repeat(8)}Then $${price} per month.`;
    const quote = quoteOf(messageOf(changed([block("Pro", line("Old", 29))], [block("Pro", line("New", 49))])));
    expect(quote).toMatch(/^Pro\n- .*\$29 per month\.\n\+ .*\$49 per month\.$/);
  });

  it("stays short when a whole page changes", () => {
    const page = (name: string) => Array.from({ length: 200 }, (_, i) => block(`${name} ${i} ${"x".repeat(500)}`, `$${i}`, "y".repeat(900)));
    const message = messageOf(changed(page("Old"), page("New")));
    expect(message.text.length).toBeLessThanOrEqual(4_096);
    expect(message.text).toMatch(/… and \d+ more lines\n\nChange 6 · confirmed/);
  });

  it("explains a price table that only has a new order", () => {
    const table = (...prices: string[]) => [block("Compare", "Pro", "Team", ...prices)];
    expect(quoteOf(messageOf(changed(table("$20", "$40"), table("$40", "$20"))))).toBe("Same text in a new order or place: Compare");
  });

  it("removes invisible characters that hide or reverse text", () => {
    const message = messageOf(changed([block("Pro", "$20")], [block("Pro", "$2\u202E5\u200B \u0007now\uD800")]));
    expect(quoteOf(message)).toBe("Pro\n- $20\n+ $25 now");
  });

  it("never cuts an emoji in half", () => {
    for (const padding of ["", "x"]) {
      const line = (end: string) => `${padding}${"🎉".repeat(200)}${end}`;
      const plans = (...prices: string[]) => Array.from({ length: 12 }, (_, i) => block(line(`${i}`), "Pro", "Team", ...prices));
      const messages = [
        changed([block(line("a"), "$20", line("a"))], [block(line("a"), "$20", line("b"))]),
        changed(plans("$20", "$40"), plans("$40", "$20")),
      ].map(messageOf);
      for (const { text } of messages) expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    }
  });

  it("stays short with a very long company name", () => {
    const source = { company: "x".repeat(5_000), url: "https://acme.com/", isCanary: true };
    expect(buildMessage({ ...changed([], []), source }, null).text.length).toBeLessThan(400);
    expect(buildFallback(alert({ source })).text.length).toBeLessThan(400);
  });

  it("marks the test page", () => {
    const canary = { company: "Pricing test page", url: "https://example.com/", isCanary: true };
    expect(buildMessage({ ...changed([], []), source: canary }, null).text).toMatch(/^\[TEST\] Pricing test page changed/);
  });

  it("still says that something changed when the texts can't be compared", () => {
    expect(quoteOf(buildMessage(alert(), null))).toBe("The change could not be read.");
  });
});

describe("buildMessage: failures and the digest", () => {
  it("quotes the reason, because it can contain an address from another site", () => {
    const message = buildMessage(alert({ kind: "source_dead", detail: "redirected: https://evil.example/" }), null);
    expect(message.text).toMatch(/^Acme: checks stopped/);
    expect(quoteOf(message)).toBe("redirected: https://evil.example/");
  });

  it.each([
    ["no_prices", /^Acme: no prices on the page, twice in a row/],
    ["source_unstable", /^Acme: the page is different on every check/],
  ] as const)("%s", (kind, text) => {
    expect(buildMessage(alert({ kind }), null)).toMatchObject({ text: expect.stringMatching(text), button: { url: "https://acme.com/pricing" } });
  });

  it("names the failed run, the page and the reason", () => {
    const detail = "141: Source 6 (https://acme.com/pricing): Durable Object exceeded its CPU time limit";
    const message = buildMessage(alert({ kind: "run_failed", detail, source: null }), null);
    expect(message.text).toMatch(/^A run failed\n/);
    expect(quoteOf(message)).toBe(detail);
    expect(message.button).toBeUndefined();
  });

  it.each(["source_dead", "run_failed", "digest"] as const)("%s fits in one message", (kind) => {
    expect(buildMessage(alert({ kind, detail: "x".repeat(5_000) }), null).text.length).toBeLessThanOrEqual(4_096);
  });

  it("has a short text for a message that Telegram doesn't accept", () => {
    expect(buildFallback(alert()).text).toBe("Acme: alert 12 (change) could not be shown. Look at it in the database.");
  });
});

describe("buildDigest", () => {
  const days = { days: "21 Dec – 28 Dec" };
  const week: WeekSummary = { checks: 377, failedChecks: 2, failedRuns: 1, noise: 3, important: [], unimportant: [], problems: [], silent: [] };

  it("sums up a quiet week", () => {
    expect(buildDigest(days, week)).toBe(
      "Your week: 21 Dec – 28 Dec\n\nPage checks: 377, failed: 2\nFailed runs: 1\nChanges that went away again: 3\n\nImportant changes: 0\nOther changes, without an alert: 0\n\nAll pages work.",
    );
  });

  it("names the changes and the pages with a problem", () => {
    const text = buildDigest(days, {
      ...week,
      important: [{ id: 6, company: "Receiptor AI" }],
      unimportant: [{ id: 2, company: "ElevenLabs" }, { id: 7, company: "Missive" }],
      problems: [{ company: "Acme", status: "dead" }],
      silent: ["Softr"],
    });
    expect(text).toContain("Important changes: 1\nReceiptor AI (change 6)\n");
    expect(text).toContain("without an alert: 2\nElevenLabs (change 2), Missive (change 7)\n");
    expect(text).toContain("Pages with a problem: Acme (checks stopped)");
    expect(text).toContain("No good answer for two days: Softr");
    expect(text).not.toContain("All pages work");
  });

  it.each<Partial<WeekSummary>>([{ silent: ["Softr"] }, { problems: [{ company: "Acme", status: "blocked" }] }])("doesn't say that all is well with %j", (problem) => {
    expect(buildDigest(days, { ...week, ...problem })).not.toContain("All pages work");
  });

  it("fits in one message in the worst week", () => {
    const many = Array.from({ length: 500 }, (_, id) => ({ id, company: "A company with a long name", status: "dead" }));
    const detail = buildDigest(days, { ...week, important: many, unimportant: many, problems: many, silent: many.map(({ company }) => company) });
    expect(buildMessage(alert({ kind: "digest", detail, source: null }), null).text.length).toBeLessThanOrEqual(4_096);
    expect(detail).toContain("and 460 more");
  });
});

describe("isNight", () => {
  it.each([
    ["2026-12-26T20:59:00Z", false],
    ["2026-12-26T21:00:00Z", true],
    ["2026-12-26T23:30:00Z", true],
    ["2026-12-27T06:59:00Z", true],
    ["2026-12-27T07:00:00Z", false],
    // Summer time.
    ["2026-07-01T20:00:00Z", true],
    ["2026-07-01T06:00:00Z", false],
  ])("%s in Skopje: %s", (time, expected) => {
    expect(isNight(new Date(time))).toBe(expected);
  });
});
