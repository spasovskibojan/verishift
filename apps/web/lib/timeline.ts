import { changedLines, type LineChange } from "@verishift/core";
import type { ChangeDetails, PublicChange } from "@verishift/db";

const MAX_PLACES = 3;
const MAX_LINE_CHANGES = 4;

const DAY = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
const DAY_AND_TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "long",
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
  replaced: Required<LineChange>[];
  removed: NonNullable<LineChange["before"]>[];
  added: NonNullable<LineChange["after"]>[];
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

// The first changed places of a page, and how many more there are.
export function shownPlaces({ sections, reordered }: ChangeDetails): { places: Place[]; hidden: number } {
  const places = sections.slice(0, MAX_PLACES).map(placeOf);
  return { places, hidden: sections.length - places.length + reordered.length };
}

function placeOf(section: ChangeDetails["sections"][number]): Place {
  const changes = changedLines(section);
  const shown = changes.slice(0, MAX_LINE_CHANGES);
  return {
    heading: section.heading,
    replaced: shown.flatMap(({ before, after }) => (before && after ? [{ before, after }] : [])),
    removed: shown.flatMap(({ before, after }) => (before && !after ? [before] : [])),
    added: shown.flatMap(({ before, after }) => (after && !before ? [after] : [])),
    hidden: changes.length - shown.length,
  };
}
