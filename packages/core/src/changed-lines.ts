import { hasPrice } from "./quality.ts";
import type { ChangedSection } from "./summarize-change.ts";

// A longer line is shortened to its changed words.
const MAX_WHOLE_LINE_LENGTH = 160;
const MAX_LINE_LENGTH = 230;
// Finding the lines that belong together compares each with each, and a run has little CPU time.
const MAX_COMPARED_LINES = 30;

// Enough words around a difference to understand it.
const SHOWN_AROUND = 10;
// "$" and "per" are words too, so a price is a few words long.
const PRICE_REACH = 3;
// About 500 × 500 words. Without a limit two huge lines could use up the CPU of a run.
const MAX_COMPARISONS = 250_000;
const ELLIPSIS = "…";
// "5Team" is a number and a word, "1,000.50" is one number.
const WORD = /\p{L}+|\p{N}+(?:[.,]\p{N}+)*|\s+|[^\p{L}\p{N}\s]/gu;

export interface TextPart {
  text: string;
  isChanged: boolean;
}

// An old line with the new one that replaced it. One of them is missing when a line was only removed or only added.
export interface LineChange {
  before?: TextPart[];
  after?: TextPart[];
}

// Every old line together with the new one that is most like it, prices first. Lines over the limit are left out.
export function changedLines({ removed, added }: Pick<ChangedSection, "removed" | "added">, maxLines = MAX_COMPARED_LINES): LineChange[] {
  const olds = pricedFirst(removed).slice(0, maxLines);
  const news = pricedFirst(added).slice(0, maxLines);
  const pairs = olds.map((before): { before?: string; after?: string } => {
    const match = mostAlike(before, news);
    return match === -1 ? { before } : { before, after: news.splice(match, 1)[0]! };
  });
  pairs.push(...news.map((after) => ({ after })));

  const isPriced = ({ before = "", after = "" }) => hasPrice(before) || hasPrice(after);
  return [...pairs.filter(isPriced), ...pairs.filter((pair) => !isPriced(pair))].map(({ before, after }) => ({
    ...(before !== undefined && { before: shownParts(before, after) }),
    ...(after !== undefined && { after: shownParts(after, before) }),
  }));
}

export function textOf(parts: readonly TextPart[]): string {
  return parts.map(({ text }) => text).join("");
}

export function shorten(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  // Never half an emoji: Telegram doesn't accept it.
  return text.slice(0, maxLength - ELLIPSIS.length).replace(/[\uD800-\uDBFF]$/, "") + ELLIPSIS;
}

function pricedFirst(lines: string[]): string[] {
  return [...lines.filter(hasPrice), ...lines.filter((line) => !hasPrice(line))];
}

function shownParts(line: string, other?: string): TextPart[] {
  if (other === undefined) return [{ text: shorten(line, MAX_LINE_LENGTH), isChanged: false }];
  const parts = line.length > MAX_WHOLE_LINE_LENGTH ? changedPart(line, other, MAX_LINE_LENGTH) : wholeLine(line, other);
  const text = shorten(textOf(parts), MAX_LINE_LENGTH);
  let start = 0;
  return parts.flatMap((part) => {
    const end = start + part.text.length;
    const shown = { ...part, text: text.slice(start, end) };
    start = end;
    return shown.text ? [shown] : [];
  });
}

function wholeLine(line: string, other: string): TextPart[] {
  const words = wordsOf(line);
  const { places, isNew } = changedPlaces(words, wordsOf(other));
  return isMostlyNew(words, places) ? [{ text: line, isChanged: false }] : partsOf(words, words.map(() => true), isNew);
}

// Shortens a line to the words that are different in the other line, each with some words around it.
// When that is still too long, only the changed prices are left.
export function changedPart(line: string, other: string, maxLength = Infinity): TextPart[] {
  const words = wordsOf(line);
  const { places, isNew } = changedPlaces(words, wordsOf(other));
  const parts =
    places.length === 0 || isMostlyNew(words, places) ? [{ text: line, isChanged: false }] : partsOf(words, around(words, places), isNew);
  if (textOf(parts).length <= maxLength) return parts;

  const isInPrice = (place: number) =>
    /[\p{N}\p{Sc}]/u.test(words[place]!) &&
    hasPrice(words.slice(Math.max(0, place - PRICE_REACH), place + PRICE_REACH + 1).join(""));
  const prices = places.filter(isInPrice);
  return prices.length > 0 ? partsOf(words, around(words, prices), isNew) : parts;
}

// Marking most of a line says nothing.
function isMostlyNew(words: string[], places: number[]): boolean {
  return places.length > words.length / 2;
}

function around(words: string[], places: number[]): boolean[] {
  const isShown = words.map(() => false);
  for (const place of places) isShown.fill(true, Math.max(0, place - SHOWN_AROUND), place + SHOWN_AROUND + 1);
  return isShown;
}

function partsOf(words: string[], isShown: boolean[], isNew: ReadonlySet<number>): TextPart[] {
  const parts: TextPart[] = [];
  const add = (text: string, isChanged: boolean) => {
    const last = parts.at(-1);
    if (last?.isChanged === isChanged) last.text += text;
    else parts.push({ text, isChanged });
  };
  words.forEach((word, index) => {
    // A space between two changed words belongs to them.
    const isJoined = /^\s+$/.test(word) && isNew.has(index - 1) && isNew.has(index + 1);
    if (isShown[index]) add(word, isNew.has(index) || isJoined);
    else if (index === 0 || isShown[index - 1]) add(ELLIPSIS, false);
  });
  return parts;
}

// The index of the line that shares the most words, or -1 when none shares any.
export function mostAlike(line: string, others: readonly string[]): number {
  const own = new Set(meaningfulWords(line));
  let [best, bestCount] = [-1, 0];
  others.forEach((other, index) => {
    const count = new Set(meaningfulWords(other).filter((word) => own.has(word))).size;
    if (count > bestCount) [best, bestCount] = [index, count];
  });
  return best;
}

function wordsOf(text: string): string[] {
  return text.match(WORD) ?? [];
}

function meaningfulWords(text: string): string[] {
  return wordsOf(text).filter((word) => /[\p{L}\p{N}\p{Sc}]/u.test(word));
}

// `places`: where `words` has something else than `others`, or where `others` has more. `isNew`: only the first kind.
// In very long texts only the words that `others` never has between the same neighbours.
function changedPlaces(words: string[], others: string[]): { places: number[]; isNew: Set<number> } {
  let start = 0;
  while (start < words.length && words[start] === others[start]) start++;
  let end = 0;
  while (end < Math.min(words.length, others.length) - start && words.at(-1 - end) === others.at(-1 - end)) end++;
  const own = words.slice(start, words.length - end);
  const other = others.slice(start, others.length - end);
  if (own.length * other.length > MAX_COMPARISONS) {
    const withNeighbours = (list: string[], index: number) => list.slice(Math.max(0, index - 1), index + 2).join("");
    const known = new Set(others.map((_, index) => withNeighbours(others, index)));
    const places = own.flatMap((_, index) => (known.has(withNeighbours(words, start + index)) ? [] : [start + index]));
    return { places, isNew: new Set(places) };
  }

  // shared[i][j]: how many words own[i…] and other[j…] have in common, in the same order.
  const shared = Array.from({ length: own.length + 1 }, () => new Uint16Array(other.length + 1));
  for (let i = own.length - 1; i >= 0; i--) {
    for (let j = other.length - 1; j >= 0; j--) {
      shared[i]![j] = own[i] === other[j] ? shared[i + 1]![j + 1]! + 1 : Math.max(shared[i + 1]![j]!, shared[i]![j + 1]!);
    }
  }

  const places = new Set<number>();
  const isNew = new Set<number>();
  let [i, j] = [0, 0];
  while (i < own.length || j < other.length) {
    if (i < own.length && j < other.length && own[i] === other[j]) {
      i++;
      j++;
      continue;
    }
    places.add(Math.min(start + i, words.length - 1));
    if (i < own.length && (j === other.length || shared[i + 1]![j]! >= shared[i]![j + 1]!)) {
      isNew.add(start + i);
      i++;
    } else j++;
  }
  return { places: [...places], isNew };
}
