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
  const long = "x".repeat(200);

  it("shows the old and the new lines", () => {
    expect(shownPlaces({ sections: [section("Pro")], reordered: [] })).toEqual({ places: [section("Pro")], longTexts: null, hidden: 0 });
  });

  it("shows none of the lines when one of them is too long, so no old price stands alone", () => {
    const { places, longTexts } = shownPlaces({ sections: [section("Pro", ["$20"], [`$25 ${long}`])], reordered: [] });
    expect(places).toEqual([]);
    expect(longTexts).toBe("Longer texts changed in Pro.");
  });

  it("names the places with long texts once and counts the others", () => {
    const sections = ["Free", "Basic", "Basic", "", long].map((name) => section(name, [long]));
    expect(shownPlaces({ sections, reordered: [] }).longTexts).toBe("Longer texts changed in Free, Basic and 2 more places.");
  });

  it("counts long texts when none of their places has a usable name", () => {
    const describeLong = (names: string[]) => shownPlaces({ sections: names.map((name) => section(name, [long])), reordered: [] }).longTexts;
    expect(describeLong([""])).toBe("A longer text changed.");
    expect(describeLong(["", long])).toBe("2 longer texts changed.");
  });

  it("counts the places that are left out", () => {
    const { places, hidden } = shownPlaces({ sections: ["A", "B", "C", "D", "E"].map((name) => section(name)), reordered: ["F"] });
    expect(places.map(({ heading }) => heading)).toEqual(["A", "B", "C"]);
    expect(hidden).toBe(3);
  });
});
