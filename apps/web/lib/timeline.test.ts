import { describe, expect, it } from "vitest";
import { formatTime, groupByDay, shownPlaces } from "./timeline.ts";

const change = (date: string) => ({ id: 1, company: "Acme", url: "https://acme.com/", date: new Date(date), details: { sections: [], reordered: [] } });
const section = (heading: string, removed: string[] = ["$20"], added: string[] = ["$25"]) => ({ heading, removed, added });

describe("groupByDay", () => {
  it("puts the changes of one day in UTC together and keeps their order", () => {
    const days = groupByDay(["2026-12-26T23:59:00Z", "2026-12-26T00:00:00Z", "2026-12-25T23:59:00Z"].map(change));
    expect(days.map(({ name, changes }) => [name, changes.length])).toEqual([["26 December 2026", 2], ["25 December 2026", 1]]);
  });
});

describe("formatTime", () => {
  it("names the time zone", () => {
    expect(formatTime(new Date("2026-12-26T00:05:00Z"))).toBe("26 December at 00:05 UTC");
  });
});

describe("shownPlaces", () => {
  const plain = (text: string) => [{ text, isChanged: false }];

  it("puts an old line next to the new one, and marks what is different", () => {
    const { places } = shownPlaces({ sections: [section("Pro", ["$20 per user"], ["$25 per user"])], reordered: [] });
    const price = (amount: string) => [...plain("$"), { text: amount, isChanged: true }, ...plain(" per user")];
    expect(places).toEqual([{ heading: "Pro", replaced: [{ before: price("20"), after: price("25") }], removed: [], added: [], hidden: 0 }]);
  });

  it("shows the changed words of a long text", () => {
    const text = (word: string) => `${"same ".repeat(100)}${word}${" same".repeat(100)}`;
    const { places } = shownPlaces({ sections: [section("Pro", [text("old")], [text("new")])], reordered: [] });
    expect(places[0]!.replaced[0]!.after).toContainEqual({ text: "new", isChanged: true });
  });

  it("keeps lines without a partner apart", () => {
    const { places } = shownPlaces({ sections: [section("Pro", ["Monthly"], ["SSO"])], reordered: [] });
    expect(places[0]).toMatchObject({ replaced: [], removed: [plain("Monthly")], added: [plain("SSO")] });
  });

  it("counts the lines and the places that are left out", () => {
    const { places, hidden } = shownPlaces({
      sections: [section("A", [], ["a", "b", "c", "d", "e", "f"]), ...["B", "C", "D", "E"].map((name) => section(name))],
      reordered: ["F"],
    });
    expect(places.map((place) => [place.heading, place.hidden])).toEqual([["A", 2], ["B", 0], ["C", 0]]);
    expect(hidden).toBe(3);
  });
});
