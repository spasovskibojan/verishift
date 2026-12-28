import { hasPrice } from "@verishift/core";

// Enough words around a difference to understand it.
const SHOWN_AROUND = 10;
// "$" and "per" are words too, so a price is a few words long.
const PRICE_REACH = 3;
// About 500 × 500 words. Without a limit two huge lines could use up the CPU of a run.
const MAX_COMPARISONS = 250_000;
const ELLIPSIS = "…";
// "5Team" is a number and a word, "1,000.50" is one number.
const WORD = /\p{L}+|\p{N}+(?:[.,]\p{N}+)*|\s+|[^\p{L}\p{N}\s]/gu;

// Shortens a line to the words that are different in the other line, each with some words around it.
// When that is still too long, only the changed prices are left.
export function changedPart(line: string, other: string, maxLength = Infinity): string {
  const words = wordsOf(line);
  const places = changedPlaces(words, wordsOf(other));
  const part = places.length === 0 || places.length > words.length / 2 ? line : wordsAround(words, places);
  if (part.length <= maxLength) return part;

  const isInPrice = (place: number) =>
    /[\p{N}\p{Sc}]/u.test(words[place]!) &&
    hasPrice(words.slice(Math.max(0, place - PRICE_REACH), place + PRICE_REACH + 1).join(""));
  const prices = places.filter(isInPrice);
  return prices.length > 0 ? wordsAround(words, prices) : part;
}

function wordsAround(words: string[], places: number[]): string {
  const isShown = words.map(() => false);
  for (const place of places) isShown.fill(true, Math.max(0, place - SHOWN_AROUND), place + SHOWN_AROUND + 1);
  return words.map((word, index) => (isShown[index] ? word : index === 0 || isShown[index - 1] ? ELLIPSIS : "")).join("");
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

// Where `words` has something else than `others`, or where `others` has more. In very long texts only the words
// that `others` never has between the same neighbours.
function changedPlaces(words: string[], others: string[]): number[] {
  let start = 0;
  while (start < words.length && words[start] === others[start]) start++;
  let end = 0;
  while (end < Math.min(words.length, others.length) - start && words.at(-1 - end) === others.at(-1 - end)) end++;
  const own = words.slice(start, words.length - end);
  const other = others.slice(start, others.length - end);
  if (own.length * other.length > MAX_COMPARISONS) {
    const withNeighbours = (list: string[], index: number) => list.slice(Math.max(0, index - 1), index + 2).join("");
    const known = new Set(others.map((_, index) => withNeighbours(others, index)));
    return own.flatMap((_, index) => (known.has(withNeighbours(words, start + index)) ? [] : [start + index]));
  }

  // shared[i][j]: how many words own[i…] and other[j…] have in common, in the same order.
  const shared = Array.from({ length: own.length + 1 }, () => new Uint16Array(other.length + 1));
  for (let i = own.length - 1; i >= 0; i--) {
    for (let j = other.length - 1; j >= 0; j--) {
      shared[i]![j] = own[i] === other[j] ? shared[i + 1]![j + 1]! + 1 : Math.max(shared[i + 1]![j]!, shared[i]![j + 1]!);
    }
  }

  const places = new Set<number>();
  let [i, j] = [0, 0];
  while (i < own.length || j < other.length) {
    if (i < own.length && j < other.length && own[i] === other[j]) {
      i++;
      j++;
      continue;
    }
    places.add(Math.min(start + i, words.length - 1));
    if (i < own.length && (j === other.length || shared[i + 1]![j]! >= shared[i]![j + 1]!)) i++;
    else j++;
  }
  return [...places];
}
