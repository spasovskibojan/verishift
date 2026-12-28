import type { ChangeDetails, PublicChange } from "@verishift/db";

const MAX_PLACES = 3;
const MAX_LINES = 6;
const MAX_LINE_LENGTH = 160;
const MAX_NAMES = 4;
const MAX_NAME_LENGTH = 60;

const DAY = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
const DAY_AND_TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const LIST = new Intl.ListFormat("en-GB");

export interface Day {
  name: string;
  changes: PublicChange[];
}

type Place = ChangeDetails["sections"][number];

export interface ShownPlaces {
  places: Place[];
  // Places with lines that are too long for a list. An old line is never shown without its new one.
  longTexts: string | null;
  hidden: number;
}

export function formatTime(date: Date): string {
  return `${DAY_AND_TIME.format(date)} UTC`;
}

// Expects the changes in the order of their dates.
export function groupByDay(changes: PublicChange[]): Day[] {
  const days: Day[] = [];
  for (const change of changes) {
    const name = DAY.format(change.date);
    if (days.at(-1)?.name === name) days.at(-1)!.changes.push(change);
    else days.push({ name, changes: [change] });
  }
  return days;
}

export function shownPlaces({ sections, reordered }: ChangeDetails): ShownPlaces {
  const short = sections.filter(fitsInList);
  const long = sections.filter((section) => !fitsInList(section));
  const places = short.slice(0, MAX_PLACES);
  return {
    places,
    longTexts: long.length > 0 ? describeLongTexts(long) : null,
    hidden: short.length - places.length + reordered.length,
  };
}

function fitsInList({ removed, added }: Place): boolean {
  const lines = [...removed, ...added];
  return lines.length <= MAX_LINES && lines.every((line) => line.length <= MAX_LINE_LENGTH);
}

function describeLongTexts(places: Place[]): string {
  const names = [...new Set(places.map(({ heading }) => heading))]
    .filter((name) => name && name.length <= MAX_NAME_LENGTH)
    .slice(0, MAX_NAMES);
  if (names.length === 0) return places.length === 1 ? "A longer text changed." : `${places.length} longer texts changed.`;

  const unnamed = places.filter(({ heading }) => !names.includes(heading)).length;
  const rest = unnamed > 0 ? [`${unnamed} more ${unnamed === 1 ? "place" : "places"}`] : [];
  return `Longer texts changed in ${LIST.format([...names, ...rest])}.`;
}
