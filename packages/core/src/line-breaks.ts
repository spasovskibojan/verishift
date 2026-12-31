import { withoutMatches } from "./multiset.ts";
import type { Line } from "./page-sections.ts";
import { hasPrice } from "./quality.ts";

const BADGE = "(?:(?:most )?popular|recommended|best value)";
const BADGE_LINE = new RegExp(`^${BADGE}$`, "i");
const BADGE_AT_END = new RegExp(`(?<=\\S) ?(${BADGE})$`, "i");
// "$59", "per seat", "/month" and "billed yearly".
const MAX_PARTS = 4;

interface Version {
  // All lines of the section, because only neighbours can be parts of one line.
  lines: readonly Line[];
  // The ones that the other version doesn't have.
  changed: readonly Line[];
}

// The changed lines without those that only have their line breaks in another place: "$59per year" and "$59", "per year".
export function withoutMovedLineBreaks(before: Version, after: Version): { removed: Line[]; added: Line[] } {
  const [old, now] = [splitBadges(before), splitBadges(after)];
  const same = new Set([...joinedLines(old.lines, now.neighbours), ...joinedLines(now.lines, old.neighbours)]);
  if (same.size === 0) return { removed: [...before.changed], added: [...after.changed] };

  const removed = old.lines.filter((line) => !same.has(line));
  const added = now.lines.filter((line) => !same.has(line));
  const keyOf = ({ key }: Line) => key;
  return { removed: withoutMatches(removed, added, keyOf), added: withoutMatches(added, removed, keyOf) };
}

// A badge can move around the price, so it gets a line of its own and doesn't separate neighbours.
function splitBadges({ lines, changed }: Version): { lines: Line[]; neighbours: Line[][] } {
  const isChanged = new Set(changed);
  const split: Line[] = [];
  const neighbours: Line[][] = [[]];
  for (const line of lines) {
    if (!isChanged.has(line)) {
      neighbours.push([]);
      continue;
    }
    const parts = splitBadge(line);
    split.push(...parts);
    neighbours.at(-1)!.push(...parts.filter(({ key }) => !BADGE_LINE.test(key)));
  }
  return { lines: split, neighbours };
}

function splitBadge(line: Line): Line[] {
  const badge = BADGE_AT_END.exec(line.readable)?.[1];
  if (!badge || !hasPrice(line.readable)) return [line];
  const withoutBadge = { readable: line.readable.replace(BADGE_AT_END, ""), key: line.key.replace(BADGE_AT_END, "") };
  return [withoutBadge, { readable: badge, key: badge.toLowerCase() }];
}

// Every line that equals a few neighbours of the other version put together, and these neighbours.
function joinedLines(lines: readonly Line[], neighbours: readonly Line[][]): Line[] {
  const wholes = new Map<string, Line[]>();
  for (const line of lines) {
    const text = withoutSpaces(line);
    const alike = wholes.get(text);
    if (alike) alike.push(line);
    else wholes.set(text, [line]);
  }

  const found: Line[] = [];
  for (const group of neighbours) {
    let start = 0;
    while (start < group.length) {
      const match = findWhole(group, start, wholes);
      if (match) found.push(match.whole, ...match.parts);
      start += match?.parts.length ?? 1;
    }
  }
  return found;
}

// The whole line that the lines from `start` on make up. It is taken out, so it is used only once.
function findWhole(group: readonly Line[], start: number, wholes: ReadonlyMap<string, Line[]>): { whole: Line; parts: Line[] } | null {
  for (let count = 2; count <= MAX_PARTS && start + count <= group.length; count++) {
    const parts = group.slice(start, start + count);
    const text = joined(parts);
    if (text === null) return null;
    const whole = wholes.get(text)?.pop();
    if (whole) return { whole, parts };
  }
  return null;
}

// Null when two numbers would become one: "$5", "90" is not "$590".
function joined(parts: readonly Line[]): string | null {
  const texts = parts.map(withoutSpaces);
  const isNumberCut = texts.some((text, index) => index > 0 && /\p{N}$/u.test(texts[index - 1]!) && /^[.,]?\p{N}/u.test(text));
  return isNumberCut ? null : texts.join("");
}

function withoutSpaces({ key }: Line): string {
  return key.replace(/\s/g, "");
}
