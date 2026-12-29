import type { Block } from "./canonicalize.ts";
import { isButton, withoutMovingNumbers } from "./line-rules.ts";
import { normalizeText } from "./normalize.ts";
import { hasPrice } from "./quality.ts";

const MAX_PLAN_NAME_LENGTH = 30;
const MAX_PLAN_NAMES = 50;
const COMMON_PLAN_NAME =
  /\b(?:free|hobby|starter|basic|essentials?|standard|plus|pro|professional|premium|growth|scale|teams?|business|enterprise|ultimate)\b/i;
const ABOUT_PLANS = /\b(?:compare|plans?|pricing|included|add-?ons?)\b/i;
// Ends the description of the plans.
const FAQ = /\bfaqs?\b|^questions\b|\b(?:asked|common|pricing|more|any|your|have) questions\b/i;
// Sections that say nothing about the plans, but can stand between them.
const OTHER_TOPIC = new RegExp(
  [
    String.raw`^(?:how|what|which|who|why|when|where|can|could|is|are|am|do|does|did|will|would|should|if|i)\b.*\?$`,
    String.raw`^(?:our |happy )?customers$|\bcustomers (?:say|love)\b|\bpeople (?:like|love)\b|^what .{1,30} say\b|\b(?:loved|rated|trusted) by\b|\btrusts\b`,
    String.raw`^(?:customer )?testimonials$|^(?:customer )?reviews$|\bstories$|\bcase stud(?:y|ies)\b|^["“”„«‘]`,
    String.raw`^(?:blog|news|footnotes?|further reading|related\b.*)$`,
  ].join("|"),
  "i",
);
const WHAT_IS_INCLUDED = /\bincluded\b/i;
// "✓", "—", "3", "10 GB" and "Yes" are values: they say something only together with the name of their row.
const VALUE = /^(?:[^\p{L}]*|\d[\d.,]* ?\p{L}{1,3}\+?|yes|no)$/iu;
const TABLE_CELL = /^(?:[✓✔✗✘×✅❌—–-]|\d[\d.,]*(?: ?\p{L}{1,3})?|yes|no)$/iu;
const MIN_TABLE_CELLS = 2;
const STARTS_WITH_WORD = /^\p{L}/u;
// "$99per month", "$99 / month" and "$99/mo" are the same price. Expects small letters.
const PER_MONTH = / ?(?:(?<!\p{L})per |\/ ?)(?:month|mo)(?!\p{L})/gu;

export interface Line {
  // For people. A value is shown with the name of its row: "Projects 3".
  readable: string;
  // For comparing: without the spelling, and numbers that move all the time are replaced.
  key: string;
}

export interface Section {
  heading: string;
  // Without buttons.
  lines: Line[];
  // A feature that is only a heading: its line is that heading, and its heading is the one it belongs to.
  isHeadingOnly: boolean;
  // Describes or compares plans, so every change of its text counts.
  isPlan: boolean;
  // Shows prices or compares plans, so even the order of its lines has a meaning.
  isOrdered: boolean;
}

// Splits a cleaned page into comparable sections and marks the ones that describe plans.
export function toSections(blocks: readonly Block[]): Section[] {
  const inPlans = findPlans(blocks);
  const planNames = new Set(planNamesOf(blocks).map((name) => name.toLowerCase()));

  let owner = "";
  return blocks.map((block, index) => {
    const heading = normalizeText(block.heading);
    const text = normalizeText(block.text);
    const isPlan = inPlans[index]!;
    const isOrdered = isPlan && isPriced(block);
    if (!text) return { heading: owner, lines: toLines([heading], isPlan), isHeadingOnly: true, isPlan, isOrdered };

    owner = heading;
    const texts = text.split("\n");
    const isTable = comparesPlans(texts, planNames);
    return { heading, lines: toLines(texts, isPlan || isTable), isHeadingOnly: false, isPlan: isPlan || isTable, isOrdered: isOrdered || isTable };
  });
}

// The headings that name a plan, for finding them in the rest of the text.
export function planNamesOf(blocks: readonly Block[]): string[] {
  const names = blocks
    .filter((block) => block.heading && block.heading.length <= MAX_PLAN_NAME_LENGTH && !isOtherTopic(block.heading))
    .filter((block) => (isPriced(block) || COMMON_PLAN_NAME.test(block.heading)) && !hasPrice(block.heading))
    .map(({ heading }) => normalizeText(heading));
  return [...new Set(names)].slice(0, MAX_PLAN_NAMES);
}

// Some pages put "$" and "14" on two lines, so the whole block is searched.
function isPriced({ heading, text }: Block): boolean {
  return hasPrice(`${heading}\n${text}`);
}

function isOtherTopic(heading: string): boolean {
  return FAQ.test(heading) || (OTHER_TOPIC.test(heading) && !WHAT_IS_INCLUDED.test(heading));
}

// Plans go from the first price to the FAQ. A price or the name of a plan starts them again. Reviews, customers and
// single questions between them are left out. An unknown section counts as a part of the plans: a useless alert is better than a
// missed change.
// The page fingerprint depends on this: a change here needs a new CANON_VERSION.
export function findPlans(blocks: readonly Block[]): boolean[] {
  const priced = blocks.map(isPriced);
  // Without headings a banner with an offer looks like a plan. It counts only on a page that has no better one.
  const hasPricedHeading = blocks.some(({ heading }, index) => heading && priced[index]);

  let isInPlans = false;
  return blocks.map(({ heading }, index) => {
    if (!heading && hasPricedHeading) return false;
    if (FAQ.test(heading)) isInPlans = false;
    if (isOtherTopic(heading)) return false;
    if (!isInPlans) {
      const isNamedPlan = heading.length <= MAX_PLAN_NAME_LENGTH && COMMON_PLAN_NAME.test(heading);
      isInPlans = Boolean(priced[index]) || isNamedPlan || ABOUT_PLANS.test(heading);
      // The name of a plan can stand right before its price.
      if (!isInPlans) return Boolean(priced[index + 1]) && !isOtherTopic(blocks[index + 1]!.heading);
    }
    return isInPlans;
  });
}

function comparesPlans(lines: string[], planNames: Set<string>): boolean {
  const named = new Set(lines.map((line) => line.toLowerCase()).filter((line) => planNames.has(line)));
  return named.size >= 2 || lines.filter((line) => TABLE_CELL.test(line)).length >= MIN_TABLE_CELLS;
}

// Two ways to write the same thing get the same key.
export function spellingKey(text: string): string {
  return text.toLowerCase().replace(PER_MONTH, "/mo").replace(/ ?\/ ?/g, "/");
}

function toLines(texts: string[], isPlan: boolean): Line[] {
  let row = "";
  const lines = texts.map((text, index) => {
    if (!VALUE.test(text)) {
      // In a plan "$20/mo, billed yearly" can stand between a value and its name. "Extra seats at $5" is a row of its own.
      if (!isPlan || !hasPrice(text)) row = text;
      else if (STARTS_WITH_WORD.test(text)) row = "";
      return { text, readable: text, key: spellingKey(withoutMovingNumbers(text)) };
    }
    // A total and what it counts can be on two lines: "2.1m+", "tickets resolved".
    const next = texts[index + 1] ?? "";
    const isMoving = withoutMovingNumbers(`${text} ${next}`) === `# ${next}`;
    // Prices often stand under a list of plan names, where the last name would be wrong.
    const readable = hasPrice(text) ? text : `${row} ${text}`.trim();
    return { text, readable, key: isMoving ? "#" : spellingKey(readable) };
  });
  return lines.filter(({ text }) => !isButton(text, isPlan)).map(({ readable, key }) => ({ readable, key }));
}
