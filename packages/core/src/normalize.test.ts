import { describe, expect, it } from "vitest";
import { normalizeText } from "./normalize.ts";
import { cpuTimeOf } from "./cpu-time.ts";

describe("normalizeText", () => {
  it.each([
    ["Updated 2026-12-22T10:32:05Z", "Updated"],
    ["Updated 22.12.2026", "Updated"],
    ["Last changed on Dec 22, 2026", "Last changed on"],
    ["As of December 2026", "As of"],
    ["Updated 3 days ago", "Updated"],
    ["Last updated: 5 minutes ago", "Last updated:"],
    ["3 days ago", ""],
    ["Changelog · 2 weeks ago", "Changelog ·"],
    ["Updated at 10:32 AM", "Updated at"],
    ["Updated December 22, 2026 at 10:32 AM", "Updated"],
    ["Updated 2026-12-22 10:32:05 UTC", "Updated"],
    ["Last updated\nTuesday, December 22, 2026", "Last updated"],
    ["Prices updated: November 2026", "Prices updated:"],
    ["Prices as of 24 December 2026.", "Prices as of ."],
    ["Published Tue, 22 Dec 2026", "Published"],
    ["© 2020–2026 Acme", "Acme"],
    ["Join 12,483 teams", "Join teams"],
    ["Join over 50,000+ happy customers", "Join over happy customers"],
    ["trusted by 80,000+ companies", "trusted by companies"],
    ["Loved by 1.2M developers", "Loved by developers"],
    ["Based on 1,204 reviews", "Based on reviews"],
    ["347K+ ★★★★★ reviews", "★★★★★ reviews"],
    ["Rated by users 4.9 ★ on G2", "Rated by users ★ on G2"],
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
    "Create or join 5 teams",
    "Seats: used by 5 users",
    "Can be used by 500 users",
    "AI replies: from 500 reviews per month",
    "Based on 500 reviews / month",
    "2026 credits",
    "Phone support 9:00-17:00",
    "Restore any version up to 30 days ago",
    "Search messages from 90 days ago",
    "Can be used by 5 users",
    "gpt-4o-2024-08-06",
    "gpt-4o-2024-08-06-preview",
    "$49 ★ Most popular",
    "USD 49 ★ Most popular",
    "$49\n★ Most popular",
    "10 seats\n25\n★ Most popular",
    "Valid from 1st February 2027",
    "Free through Jan. 5, 2027",
    "Offer valid from 10:00 GMT on 22 December 2026 to 10:00 GMT on 11 January 2027",
    "Claude Haiku 4.5 was retired on December 14, 2026",
    "As of January 5, 2027, Pro costs $30",
    "Offer ends\nJanuary 5, 2027",
    "New prices from 2027-02-01",
  ])("keeps %s", (text) => {
    expect(normalizeText(text)).toBe(text);
  });

  it("stays fast on very long numbers", () => {
    const time = cpuTimeOf(() => {
      for (const text of ["1".repeat(50_000), "1,".repeat(25_000)]) normalizeText(text);
    });
    expect(time).toBeLessThan(200);
  });

  it("keeps the line structure and drops lines that were only noise", () => {
    expect(normalizeText("Pro\n3 days ago\n$20")).toBe("Pro\n$20");
  });
});
