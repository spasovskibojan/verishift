import { describe, expect, it } from "vitest";
import { parseSources } from "./sources.ts";

const HEADER = "company,website,kind,url,robots_note,tos_note";
const csv = (...rows: string[]) => [HEADER, ...rows].join("\n");

describe("parseSources", () => {
  it("turns a row into a company and a source", () => {
    expect(parseSources(csv("Small AI Co.,https://small.ai,pricing,https://www.small.ai/pricing/,ok,ok"))).toEqual([
      {
        company: { slug: "small-ai-co", name: "Small AI Co.", website: "https://small.ai/" },
        kind: "pricing",
        url: "https://www.small.ai/pricing/",
        normalizedUrl: "https://small.ai/pricing",
      },
    ]);
  });

  it("allows several pages for one company", () => {
    const sources = parseSources(
      csv("A,https://a.com,pricing,https://a.com/pricing,ok,ok", "A,https://a.com,changelog,https://a.com/changelog,ok,ok"),
    );
    expect(sources.map(({ company }) => company.slug)).toEqual(["a", "a"]);
  });

  it.each([
    ["an internal url", "A,https://a.com,pricing,http://169.254.169.254/,ok,ok", "ip_literal"],
    ["an internal website", "A,http://localhost,pricing,https://a.com/pricing,ok,ok", "internal_host"],
    ["an unknown kind", "A,https://a.com,prices,https://a.com/pricing,ok,ok", 'unknown kind "prices"'],
    ["a missing robots note", "A,https://a.com,pricing,https://a.com/pricing,,ok", '"robots_note" is empty'],
    ["a missing terms note", "A,https://a.com,pricing,https://a.com/pricing,ok, ", '"tos_note" is empty'],
    ["an unquoted comma", "A,https://a.com,pricing,https://a.com/pricing,ok,yes, sure", "expected 6 fields, got 7"],
  ])("rejects %s", (_name, row, message) => {
    expect(() => parseSources(csv(row))).toThrow(message);
  });

  it("rejects the same page written in two ways", () => {
    const row = (url: string) => `A,https://a.com,pricing,${url},ok,ok`;
    expect(() => parseSources(csv(row("https://a.com/pricing"), row("https://www.a.com/pricing/")))).toThrow("Duplicate page");
  });

  it("rejects a file with other columns", () => {
    expect(() => parseSources("company,url\nA,https://a.com")).toThrow("Expected columns");
  });
});
