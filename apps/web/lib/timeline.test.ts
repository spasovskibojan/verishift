import { describe, expect, it } from "vitest";
import { allPlaces, dayOf, formatTime, groupByDay, shownPlaces } from "./timeline.ts";

const change = (date: string) => ({
  id: 1,
  company: "Acme",
  slug: "acme",
  url: "https://acme.com/",
  date: new Date(date),
  isHistorical: false,
  previousSeenAt: null,
  firstSeenAt: new Date(date),
  details: { sections: [], reordered: [] },
  sentence: null,
  highlights: [],
  isMinor: false,
});
const section = (heading: string, removed: string[] = ["$20"], added: string[] = ["$25"]) => ({ heading, removed, added });

describe("groupByDay", () => {
  it("puts the changes of one day in UTC together and keeps their order", () => {
    const days = groupByDay(["2026-12-26T23:59:00Z", "2026-12-26T00:00:00Z", "2026-12-25T23:59:00Z"].map(change));
    expect(days.map(({ name, changes }) => [name, changes.length])).toEqual([["26 December 2026", 2], ["25 December 2026", 1]]);
  });
});

describe("dayOf", () => {
  const between = (previous: string, date: string) => dayOf({ date: new Date(date), isHistorical: true, previousSeenAt: new Date(previous) });

  it("never names one day for a change from an archive", () => {
    expect(between("2026-09-07T21:40:28Z", "2026-10-11T05:58:03Z")).toBe("Between 7 September and 11 October 2026");
    expect(between("2025-12-10T00:00:00Z", "2026-01-15T00:00:00Z")).toBe("Between 10 December 2025 and 15 January 2026");
  });
});

describe("formatTime", () => {
  it("names the time zone", () => {
    expect(formatTime(new Date("2026-12-26T00:05:00Z"))).toBe("26 December 2026 at 00:05 UTC");
  });
});

describe("shownPlaces", () => {
  const plain = (text: string) => [{ text, isChanged: false }];

  it("puts an old line next to the new one, and marks what is different", () => {
    const valueOf = (value: number) => ({ value, unit: "USD", per: "month" as const, billed: null, isPerSeat: true, line: `$${value} per user` });
    const claims = [{ kind: "price" as const, plan: "Pro", before: valueOf(20), after: valueOf(25) }];
    const { places } = shownPlaces({ sections: [section("Pro", ["$20 per user"], ["$25 per user"])], reordered: [], claims });
    const price = (amount: string) => [...plain("$"), { text: amount, isChanged: true }, ...plain(" per user")];
    expect(places).toEqual([{ heading: "Pro", replaced: [{ before: price("20"), after: price("25") }], removed: [], added: [], hidden: 0 }]);
  });

  it("shows the changed words of a long text", () => {
    const text = (word: string) => `${"same ".repeat(100)}${word}${" same".repeat(100)}`;
    const { places } = shownPlaces({ sections: [section("Pro", [text("old")], [text("new")])], reordered: [] });
    expect(places[0]!.replaced[0]!.after).toContainEqual({ text: "new", isChanged: true });
  });

  it("keeps two prices apart when nobody knows if one became the other", () => {
    const { places } = shownPlaces({ sections: [section("Pro", ["$20 per user"], ["$25 per user"])], reordered: [] });
    expect(places).toEqual([{ heading: "Pro", replaced: [], removed: [plain("$20 per user")], added: [plain("$25 per user")], hidden: 0 }]);
  });

  it("keeps lines without a partner apart", () => {
    const { places } = shownPlaces({ sections: [section("Pro", ["Monthly"], ["SSO"])], reordered: [] });
    expect(places[0]).toMatchObject({ replaced: [], removed: [plain("Monthly")], added: [plain("SSO")] });
  });

  it("counts the lines and the places that are left out", () => {
    const { places, moved, hidden } = shownPlaces({
      sections: [section("A", [], ["a", "b", "c", "d", "e", "f"]), ...["B", "C", "D", "E"].map((name) => section(name))],
      reordered: ["F", "", "H", "I"],
    });
    expect(places.map((place) => [place.heading, place.hidden])).toEqual([["A", 2], ["B", 0], ["C", 0]]);
    expect(moved).toEqual(["F", "a price list", "H"]);
    expect(hidden).toBe(3);
  });

  it("counts every line of a long list", () => {
    const { places } = shownPlaces({ sections: [section("A", [], Array.from({ length: 50 }, (_, index) => `Feature ${index}`))], reordered: [] });
    expect(places[0]).toMatchObject({ added: { length: 4 }, hidden: 46 });
  });
});

describe("allPlaces", () => {
  it("leaves nothing out", () => {
    const lines = Array.from({ length: 50 }, (_, index) => `Feature ${index}`);
    const { places, moved, hidden } = allPlaces({ sections: ["A", "B", "C", "D"].map((name) => section(name, [], lines)), reordered: ["E", "F", "G", "H"] });
    expect(places.map((place) => [place.added.length, place.hidden])).toEqual(Array.from({ length: 4 }, () => [50, 0]));
    expect([moved.length, hidden]).toEqual([4, 0]);
  });
});
