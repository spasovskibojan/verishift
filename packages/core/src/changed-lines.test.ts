import { describe, expect, it } from "vitest";
import { changedLines, changedPart as changedParts, mostAlike, textOf } from "./changed-lines.ts";

const filler = "the same words stand here and say nothing new at all ".repeat(8);

const changedPart = (...args: Parameters<typeof changedParts>) => textOf(changedParts(...args));
const marked = (parts: ReturnType<typeof changedParts> = []) => parts.map(({ text, isChanged }) => (isChanged ? `[${text}]` : text)).join("");

describe("changedPart", () => {
  it("shows every difference of a long line, also a price at its end", () => {
    const line = (users: number, price: number) => `Up to ${users} users. ${filler}Then $${price} per month.`;
    expect(changedPart(line(3, 20), line(5, 99))).toMatch(/^Up to 3 users\. .*….* Then \$20 per month\.$/);
    expect(changedPart(line(5, 99), line(3, 20))).toMatch(/^Up to 5 users\. .*….* Then \$99 per month\.$/);
  });

  it("shows the place where the other line has more", () => {
    const [short, long] = [`${filler}Client: 5Team ${filler}`, `${filler}Client: 55 + 5Team ${filler}`];
    expect(changedPart(short, long)).toMatch(/^….*Client: 5Team.*…$/);
    expect(changedPart(long, short)).toMatch(/^….*Client: 55 \+ 5Team.*…$/);
  });

  it("keeps the changed price when there is no room for every difference", () => {
    const line = (word: string, price: number) => `${`${word} `.repeat(700)}Then $${price} per month.`;
    expect(changedPart(line("old", 20), line("new", 99), 100)).toMatch(/^….*\$20 per month\.$/);
    expect(changedPart(line("new", 99), line("old", 20), 100)).toMatch(/^….*\$99 per month\.$/);
  });

  it("doesn't take a changed word next to an unchanged price for a changed price", () => {
    const line = (word: string, price: number) => `${word} $5 per user. ${filler}${`${word} `.repeat(300)}${filler}Then $${price} per month.`;
    const part = changedPart(line("old", 20), line("new", 99), 100);
    expect(part).toContain("$20 per month.");
    expect(part).not.toContain("$5");
  });

  it("finds a changed price in huge lines, also when its number stands somewhere else too", () => {
    const line = (word: string, price: number) => `Up to 99 seats and 20 guests. ${`${word} `.repeat(700)}Then $${price} per month.`;
    expect(changedPart(line("old", 20), line("new", 99), 100)).toMatch(/^….{0,60}\$20 per month\.$/);
  });

  it("leaves a line alone when most of it is new", () => {
    expect(changedPart("API and CLI access", "Priority support for teams")).toBe("API and CLI access");
  });

  it("stays fast with huge lines", () => {
    const words = (seed: number) => Array.from({ length: 200_000 }, (_, i) => `w${(i * seed) % 997}`).join(" ");
    const start = performance.now();
    changedPart(words(3), words(7));
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

describe("mostAlike", () => {
  it("finds the changed line, not the one in the same place", () => {
    expect(mostAlike("Client: 55 seats", ["New: SCIM", "Client: 5 seats"])).toBe(1);
  });

  it("finds nothing when no word is the same", () => {
    expect(mostAlike("$79", ["Get in touch, please"])).toBe(-1);
  });
});

describe("changedLines", () => {
  it("marks the words that are different, and nothing where a word is only missing", () => {
    const [change] = changedLines({ removed: ["API, MCP, and CLI access"], added: ["API and CLI access"] });
    expect(marked(change!.before)).toBe("API[, MCP,] and CLI access");
    expect(marked(change!.after)).toBe("API and CLI access");
  });

  it("shortens long lines around the marked words", () => {
    const [change] = changedLines({ removed: [`${filler}Credits cover replies. ${filler}`], added: [`${filler}Credits cover calls and replies. ${filler}`] });
    expect(marked(change!.after)).toMatch(/^….*Credits cover \[calls and \]replies\..*…$/);
    expect(textOf(change!.after!).length).toBeLessThanOrEqual(230);
  });

  const valueOf = (value: number) => ({ value, unit: "USD", per: "month" as const, billed: null, isPerSeat: false, line: `Pro $${value} per month` });
  const claims = [{ kind: "price" as const, plan: "Pro", before: valueOf(20), after: valueOf(25) }];

  it("puts a changed price first and keeps a line without a partner alone", () => {
    const changes = changedLines({ removed: ["Free support", "Pro $20 per month"], added: ["Pro $25 per month", "SSO"] }, { claims });
    expect(changes.map(({ before, after }) => [marked(before), marked(after)])).toEqual([
      ["Pro $[20] per month", "Pro $[25] per month"],
      ["Free support", ""],
      ["", "SSO"],
    ]);
  });

  it("finds the claimed price among others that look more alike", () => {
    const [change] = changedLines({ removed: ["Pro $20 per month"], added: ["Pro plan $90 per month", "Pro $25 per month"] }, { claims });
    expect(textOf(change!.after!)).toBe("Pro $25 per month");
    expect(change!.isUnclear).toBeUndefined();
  });

  it.each([
    ["two prices without a claim", "Pro $20 per month", "Pro $25 per month", true],
    ["a price next to a number", "$20", "20 seats", true],
    ["the same price in other words", "$20 per user per month", "$20/month per user", undefined],
    ["the same sentence with another price", "Add more custom domains to your site for $15/month", "Add more custom domains to your site for $13/month", undefined],
  ])("says whether it is clear: %s", (_name, before, after, isUnclear) => {
    expect(changedLines({ removed: [before], added: [after] })).toMatchObject([{ before: expect.anything(), after: expect.anything() }]);
    expect(changedLines({ removed: [before], added: [after] })[0]!.isUnclear).toBe(isUnclear);
  });

  it("never compares the prices of two billings", () => {
    const switched = claims.map((claim) => ({ ...claim, kind: "billing_switch" as const }));
    expect(changedLines({ removed: ["Pro $20 per month"], added: ["Pro $25 per month"] }, { claims: switched })[0]!.isUnclear).toBe(true);
  });

  it("calls no price changed while the old one still stands in the new line", () => {
    const [change] = changedLines({ removed: ["10 team seats then $6 for each extra activated seat"], added: ["10 team seats then $5 for each extra activated seat then $6 for each extra activated seat"] });
    expect(change!.isUnclear).toBe(true);
  });

  it("lets old and new prices without a partner take turns", () => {
    const changes = changedLines({ removed: ["$1", "$2", "$3"], added: ["8€", "9€"] });
    expect(changes.map(({ before, after }) => textOf(before ?? after!))).toEqual(["$1", "8€", "$2", "9€", "$3"]);
  });
});
