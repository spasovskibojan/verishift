import { describe, expect, it } from "vitest";
import { changedPart, mostAlike } from "./word-diff.ts";

const filler = "the same words stand here and say nothing new at all ".repeat(8);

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
