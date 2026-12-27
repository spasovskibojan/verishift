import { describe, expect, it } from "vitest";
import { isButton, isOffer, withoutMovingNumbers } from "./line-rules.ts";

describe("isOffer", () => {
  it.each([
    "20", "$", "—", "Start your trial", "Free", "Big discount", "Use code LAUNCH", "Money-back guarantee", "Unlimited", "Up to ten", "Limited",
    "Extra help", "Included", "Credits", "Overage", "Billed yearly", "Every seat", "Enterprise", "Rollover", "Add-on", "Pay as you go", "Not available", "Yes", "Custom",
    "Purchases are refundable", "Shared quota", "Maximum file size", "No contract", "Switch to annual", "Coming soon",
  ])("%s", (line) => expect(isOffer(line)).toBe(true));

  it.each(["We are a small team", "Introducing v5", "“Free for 20 people”", "Our customers", "Freedom to work"])("not: %s", (line) =>
    expect(isOffer(line)).toBe(false),
  );
});

describe("isButton", () => {
  it.each([
    ["Get started", true, true],
    ["Contact salesLog in", false, true],
    ["Contact sales", true, false],
    ["Contact sales", false, true],
    ["Join the waitlist", true, false],
    ["Subscribe $20", true, false],
    ["Get started with 5 users", true, false],
    ["✓", true, false],
    [`${"Sign up ".repeat(20)}`, true, false],
  ])("%s, in a plan: %s", (line, isPlan, expected) => expect(isButton(line, isPlan)).toBe(expected));
});

describe("withoutMovingNumbers", () => {
  it.each([
    ["2.1m+ tickets resolved", "# tickets resolved"],
    ["10 of 30 spots left", "#"],
    ["Save 20%, 5 days left", "Save 20%, #"],
    ["$20, offer ends in 3 days", "$20, offer #"],
    ["4.8/5 on G2", "# on G2"],
    ["Rated 4.7 out of 5", "Rated #"],
    ["Trusted by 12,000+ teams", "Trusted by # teams"],
    ["Sale ends in 5 days 3 hours", "Sale #"],
  ])("%s", (line, expected) => expect(withoutMovingNumbers(line)).toBe(expected));

  it.each([
    "5,000+ emails sent per month", "Up to 5k+ messages processed", "5k+ replies/month generated", "Includes 5k+ answers generated", "Trial ends in 7 days",
    "Credits expire in 30 days", "500 images generated", "10k+ messages", "$5m+ processed",
    "Links expire in 30 days", "100+ generated images", "$1.5 per review", "€ 4.5 for 100 reviews", "1.5 hours of reviews",
    "$4.5 / 5 users", "€ 4.5 / 5 users", "1.5 / 50 GB", "5,000+ emails sent", "50k+ emails sent", "$20 for 100,000+ emails sent",
    "100,000+ emails sent per month", "Includes 100,000+ emails sent", "100,000+ emails sent every day", "100,000+ emails sent monthly", "100,000+ emails sent/month",
  ])("keeps %s", (line) => expect(withoutMovingNumbers(line)).toBe(line));
});
