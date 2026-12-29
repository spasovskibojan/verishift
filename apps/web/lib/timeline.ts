import { changedLines, type LineChange } from "@verishift/core";
import type { ChangeDetails, PublicChange } from "@verishift/db";

const MAX_PLACES = 3;
const MAX_LINE_CHANGES = 4;
// A price list can stand on a page without a heading.
const NO_HEADING = "a price list";

const DAY = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
const DAY_OF_YEAR = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long" });
const DAY_AND_TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export interface Day {
  name: string;
  changes: PublicChange[];
}

export interface Place {
  heading: string;
  replaced: Required<Pick<LineChange, "before" | "after">>[];
  removed: NonNullable<LineChange["before"]>[];
  added: NonNullable<LineChange["after"]>[];
  hidden: number;
}

export function formatTime(date: Date): string {
  return `${DAY_AND_TIME.format(date)} UTC`;
}

export function formatDay(date: Date): string {
  return DAY.format(date);
}

// An archive only shows that something changed between two copies, never on which day.
export function dayOf({ date, isHistorical, previousSeenAt }: Pick<PublicChange, "date" | "isHistorical" | "previousSeenAt">): string {
  if (!isHistorical) return DAY.format(date);
  if (!previousSeenAt) return `Before ${DAY.format(date)}`;
  const isSameYear = previousSeenAt.getUTCFullYear() === date.getUTCFullYear();
  return `Between ${(isSameYear ? DAY_OF_YEAR : DAY).format(previousSeenAt)} and ${DAY.format(date)}`;
}

// Expects the changes in the order of their dates.
export function groupByDay(changes: PublicChange[]): Day[] {
  const days: Day[] = [];
  for (const change of changes) {
    const name = dayOf(change);
    if (days.at(-1)?.name === name) days.at(-1)!.changes.push(change);
    else days.push({ name, changes: [change] });
  }
  return days;
}

export interface ShownPlaces {
  places: Place[];
  // Names of places whose text only moved.
  moved: string[];
  hidden: number;
}

// The first changed places of a page, and how many more there are.
export function shownPlaces({ sections, reordered, claims }: ChangeDetails): ShownPlaces {
  const places = sections.slice(0, MAX_PLACES).map((section) => placeOf(section, changedLines(section, { claims }).slice(0, MAX_LINE_CHANGES)));
  const moved = namesOf(reordered.slice(0, MAX_PLACES));
  return { places, moved, hidden: sections.length + reordered.length - places.length - moved.length };
}

export function allPlaces({ sections, reordered, claims }: ChangeDetails): ShownPlaces {
  return { places: sections.map((section) => placeOf(section, changedLines(section, { claims, maxLines: Infinity }))), moved: namesOf(reordered), hidden: 0 };
}

function namesOf(headings: string[]): string[] {
  return headings.map((heading) => heading || NO_HEADING);
}

function placeOf(section: ChangeDetails["sections"][number], shown: LineChange[]): Place {
  const shownLines = shown.reduce((count, { before, after }) => count + (before ? 1 : 0) + (after ? 1 : 0), 0);
  return {
    heading: section.heading,
    replaced: shown.flatMap(({ before, after, isUnclear }) => (before && after && !isUnclear ? [{ before, after }] : [])),
    removed: shown.flatMap(({ before, after, isUnclear }) => (before && (!after || isUnclear) ? [before] : [])),
    added: shown.flatMap(({ before, after, isUnclear }) => (after && (!before || isUnclear) ? [after] : [])),
    hidden: section.removed.length + section.added.length - shownLines,
  };
}
