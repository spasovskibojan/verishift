import { describe, expect, it } from "vitest";
import { normalizeUrl } from "./normalize-url.ts";

const normalize = (url: string) => normalizeUrl(new URL(url));

describe("normalizeUrl", () => {
  it.each([
    "https://example.com/pricing",
    "http://example.com/pricing",
    "https://www.example.com/pricing",
    "https://EXAMPLE.com/pricing/",
    "https://example.com/pricing#api",
    "https://example.com/pricing?utm_source=x&utm_medium=y",
  ])("treats %s as the same page", (url) => {
    expect(normalize(url)).toBe("https://example.com/pricing");
  });

  it("keeps what can point to a different page", () => {
    expect(normalize("https://docs.example.com/pricing")).toBe("https://docs.example.com/pricing");
    expect(normalize("https://example.com/Pricing")).toBe("https://example.com/Pricing");
    expect(normalize("https://example.com/pricing?plan=pro")).toBe("https://example.com/pricing?plan=pro");
  });

  it("ignores the order of query parameters", () => {
    expect(normalize("https://example.com/?b=2&a=1")).toBe(normalize("https://example.com/?a=1&b=2"));
  });

  it("removes the slash of a homepage", () => {
    expect(normalize("https://example.com/")).toBe("https://example.com");
  });
});
