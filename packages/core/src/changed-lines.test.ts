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

  it("puts a changed price first and keeps a line without a partner alone", () => {
    const changes = changedLines({ removed: ["Free support", "Pro $20 per month"], added: ["Pro $25 per month", "SSO"] });
    expect(changes.map(({ before, after }) => [marked(before), marked(after)])).toEqual([
      ["Pro $[20] per month", "Pro $[25] per month"],
      ["Free support", ""],
      ["", "SSO"],
    ]);
  });
});
