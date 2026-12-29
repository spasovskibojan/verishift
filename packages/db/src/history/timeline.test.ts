import { describe, expect, it } from "vitest";
import { toChanges, toVersions } from "./timeline.ts";

const FILLER = "Everything a small team needs to plan its work together. ".repeat(5);
const page = (price: string) => `<h2>Pro</h2><p>${price}</p><p>${FILLER}</p>`;
const day = (number: number) => new Date(Date.UTC(2026, 0, number));
// One copy a day.
const copiesOf = (...prices: string[]) => prices.map((price, index) => ({ takenAt: day(index + 1), html: page(price) }));
const pricesOf = async (...prices: string[]) =>
  (await toVersions(copiesOf(...prices))).map(({ blocks }) => blocks[0]!.text.split("\n")[0]);

describe("toVersions", () => {
  it("joins the copies in a row that show the same version", async () => {
    const versions = await toVersions(copiesOf("$20", "$20", "$25"));
    expect(versions).toMatchObject([
      { firstSeenAt: day(1), lastSeenAt: day(2), copies: 2 },
      { firstSeenAt: day(3), lastSeenAt: day(3), copies: 1 },
    ]);
  });
  it("leaves out a copy without prices", async () => expect(await pricesOf("$20", "Loading", "$25")).toEqual(["$20", "$25"]));
  it.each([
    ["seen once between two equal ones", ["$20", "$25", "$20"], ["$20"]],
    ["seen once, more than one time", ["$20", "$25", "$20", "$30", "$20"], ["$20"]],
  ])("leaves out a version %s", async (_, prices, left) => expect(await pricesOf(...prices)).toEqual(left));
  it("keeps a version that was seen twice", async () => {
    expect(await pricesOf("$20", "$25", "$25", "$20")).toEqual(["$20", "$25", "$20"]);
  });
  it("keeps the last version, also when it was seen once", async () => {
    expect(await pricesOf("$20", "$25", "$20", "$25")).toEqual(["$20", "$25"]);
  });
  it("has nothing without copies", async () => expect(await toVersions([])).toEqual([]));
});

describe("toChanges", () => {
  it("compares each version with the one before it", async () => {
    const changes = toChanges(await toVersions(copiesOf("$20", "$20", "$25", "$30")));
    expect(changes.map(({ details }) => details.sections)).toEqual([
      [{ heading: "Pro", removed: ["$20"], added: ["$25"] }],
      [{ heading: "Pro", removed: ["$25"], added: ["$30"] }],
    ]);
    expect(changes[0]).toMatchObject({ before: { lastSeenAt: day(2) }, after: { firstSeenAt: day(3) } });
    expect(changes[0]!.changedBlocks).toHaveLength(2);
  });
  it("finds nothing in one version", async () => expect(toChanges(await toVersions(copiesOf("$20")))).toEqual([]));
});
