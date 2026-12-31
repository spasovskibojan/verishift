import type { Block } from "./canonicalize.ts";
import { extractClaims, type PriceClaim } from "./extract/regex.ts";
import { withoutMovedLineBreaks } from "./line-breaks.ts";
import { isOffer } from "./line-rules.ts";
import { withoutMatches } from "./multiset.ts";
import { type Line, planNamesOf, type Section, spellingKey, toSections } from "./page-sections.ts";

export interface ChangedSection {
  heading: string;
  removed: string[];
  added: string[];
}

export interface ChangeSummary {
  // Whether the change can matter to a competitor: a price, a limit, a trial or anything inside a plan.
  isImportant: boolean;
  // Only the sections that matter, in the order of the page.
  sections: ChangedSection[];
  // Headings of plans and price tables with the same text in another order or place, such as two swapped prices.
  reordered: string[];
  // The prices and limits that changed for sure. Missing in changes that were saved before the extractor existed.
  claims?: PriceClaim[];
}

interface SectionChange extends ChangedSection {
  isPlan: boolean;
  isOrdered: boolean;
  isReordered: boolean;
}

interface Pair {
  before: Section | null;
  after: Section | null;
}

// What a person and the website get to see: the summary with the prices that changed for sure.
export function describeChange(before: readonly Block[], after: readonly Block[]): ChangeSummary {
  return { ...summarizeChange(before, after), claims: extractClaims(before, after) };
}

// Compares two versions of a page. When in doubt a change is important.
export function summarizeChange(before: readonly Block[], after: readonly Block[]): ChangeSummary {
  const sections: ChangedSection[] = [];
  const planNames = planNamesOf([...before, ...after]);
  const { changes, moved } = compareVersions(before, after);
  const reordered = new Set(moved);

  for (const { heading, removed, added, isPlan, isOrdered, isReordered } of changes) {
    const changed = [...removed, ...added];
    if (isReordered && isOrdered) reordered.add(heading);
    if (changed.length > 0 && (isPlan || changed.some((line) => isOffer(line, planNames)))) sections.push({ heading, removed, added });
  }
  return { isImportant: sections.length + reordered.size > 0, sections, reordered: [...reordered] };
}

// Every changed line, also the ones that `summarizeChange` leaves out as unimportant.
export function changedSections(before: readonly Block[], after: readonly Block[]): ChangedSection[] {
  return compareVersions(before, after)
    .changes.filter(({ removed, added }) => removed.length + added.length > 0)
    .map(({ heading, removed, added }) => ({ heading, removed, added }));
}

function compareVersions(before: readonly Block[], after: readonly Block[]): { changes: SectionChange[]; moved: string[] } {
  const { pairs, moved } = compareSections(toSections(before), toSections(after));
  const changes = pairs.map((pair) => {
    const isEither = (test: (section: Section) => boolean) => [pair.before, pair.after].some((section) => section !== null && test(section));
    const { removed, added, isReordered } = compareLines(pair);
    return {
      heading: pair.after?.heading ?? pair.before?.heading ?? "",
      removed: removed.map(({ readable }) => readable),
      added: added.map(({ readable }) => readable),
      isPlan: isEither(({ isPlan }) => isPlan),
      isOrdered: isEither(({ isOrdered }) => isOrdered),
      isReordered,
    };
  });
  return { changes, moved: moved.map(nameOf) };
}

function nameOf({ isHeadingOnly, heading, lines }: Section): string {
  return isHeadingOnly ? (lines[0]?.readable ?? heading) : heading;
}

// Leaves out the sections that both versions have, finds the old version of each remaining one, and lists the plan
// sections that only changed their place.
function compareSections(before: Section[], after: Section[]): { pairs: Pair[]; moved: Section[] } {
  const removed = new Set(withoutMatches(before, after, keyOf));
  const added = new Set(withoutMatches(after, before, keyOf));
  const moved = movedSections(
    before.filter((section) => section.isPlan && !removed.has(section)),
    after.filter((section) => section.isPlan && !added.has(section)),
  );
  const pairs: Pair[] = [];

  const pairBy = (likenessOf: (section: Section) => string) => {
    const candidates = new Map<string, Section[]>();
    for (const section of [...added].reverse()) {
      const alike = candidates.get(likenessOf(section));
      if (alike) alike.push(section);
      else candidates.set(likenessOf(section), [section]);
    }
    for (const section of [...removed]) {
      const match = candidates.get(likenessOf(section))?.pop();
      if (!match) continue;
      pairs.push({ before: section, after: match });
      removed.delete(section);
      added.delete(match);
    }
  };

  pairBy(({ isHeadingOnly, heading, lines }) => JSON.stringify([isHeadingOnly, spellingKey(heading), lines.map(({ key }) => key).sort()]));
  pairBy(({ isHeadingOnly, heading }) => JSON.stringify([isHeadingOnly, spellingKey(heading)]));
  // The same text under another heading is a renamed plan. A single feature has moved to another plan instead.
  pairBy((section) => (section.isHeadingOnly ? keyOf(section) : JSON.stringify(section.lines.map(({ key }) => key))));

  for (const section of removed) pairs.push({ before: section, after: null });
  for (const section of added) pairs.push({ before: null, after: section });
  const places = new Map([...before.entries(), ...after.entries()].map(([place, section]) => [section, place]));
  const placeOf = (pair: Pair) => places.get((pair.after ?? pair.before)!)!;
  return { pairs: pairs.sort((one, two) => placeOf(one) - placeOf(two)), moved };
}

// The part between the first and the last difference in the order. A feature after another plan belongs to that plan.
function movedSections(before: Section[], after: Section[]): Section[] {
  const isSame = (one?: Section, two?: Section) => one !== undefined && two !== undefined && keyOf(one) === keyOf(two);
  let start = 0;
  while (isSame(before[start], after[start])) start++;
  let end = 0;
  while (end < after.length - start && isSame(before[before.length - 1 - end], after[after.length - 1 - end])) end++;
  return after.slice(start, after.length - end);
}

function keyOf({ isHeadingOnly, heading, lines }: Section): string {
  return JSON.stringify([isHeadingOnly, spellingKey(heading), lines.map(({ key }) => key)]);
}

function compareLines({ before, after }: Pair): { removed: Line[]; added: Line[]; isReordered: boolean } {
  const [oldLines, newLines] = [linesOf(before, after), linesOf(after, before)];
  const lineKeyOf = ({ key }: Line) => key;
  const removed = withoutMatches(oldLines, newLines, lineKeyOf);
  const added = withoutMatches(newLines, oldLines, lineKeyOf);
  const sharedKeys = (lines: Line[], own: Line[]) => {
    const changed = new Set(own);
    return JSON.stringify(lines.filter((line) => !changed.has(line)).map(lineKeyOf));
  };
  return {
    ...withoutMovedLineBreaks({ lines: oldLines, changed: removed }, { lines: newLines, changed: added }),
    isReordered: sharedKeys(oldLines, removed) !== sharedKeys(newLines, added),
  };
}

// The heading is a line too when the other version doesn't have it: a plan appeared, went away or got a new name.
function linesOf(section: Section | null, other: Section | null): Line[] {
  if (!section) return [];
  const { heading, lines, isHeadingOnly } = section;
  const isNewHeading = !isHeadingOnly && heading !== "" && heading !== other?.heading;
  return isNewHeading ? [{ readable: heading, key: spellingKey(heading) }, ...lines] : lines;
}
