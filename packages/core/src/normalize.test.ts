import { describe, expect, it } from "vitest";
import { normalizeText } from "./normalize.ts";

describe("normalizeText", () => {
  it.each([
    ["Updated 2026-12-22T10:32:05Z", "Updated"],
    ["Updated 22.12.2026", "Updated"],
    ["Last changed on Dec 22, 2026", "Last changed on"],
    ["Valid from 1st February 2027", "Valid from"],
    ["As of December 2026", "As of"],
    ["Updated 3 days ago", "Updated"],
    ["© 2020–2026 Acme", "Acme"],
    ["Join 12,483 teams", "Join teams"],
    ["Join over 50,000+ happy customers", "Join over happy customers"],
    ["trusted by 80,000+ companies", "trusted by companies"],
    ["Loved by 1.2M developers", "Loved by developers"],
    ["Based on 1,204 reviews", "Based on reviews"],
    ["347K+ ★★★★★ reviews", "★★★★★ reviews"],
  ])("removes the noise from %s", (text, expected) => {
    expect(normalizeText(text)).toBe(expected);
  });

  it.each([
    "10,000 requests/mo",
    "Up to 10,000 users",
    "$20 per user / month",
    "$1,299.00 billed yearly",
    "20€",
    "14-day trial",
    "30 days of history",
    "100 code reviews per month",
    "5 seats, then $10 each",
    "Gemini 3.1 Pro",
    "You may 10x your limits",
    "24/7 support",
    "Join 3 workspaces",
    "2026 credits",
  ])("keeps %s", (text) => {
    expect(normalizeText(text)).toBe(text);
  });

  it("keeps the line structure and drops lines that were only noise", () => {
    expect(normalizeText("Pro\nDecember 22, 2026\n$20")).toBe("Pro\n$20");
  });
});
