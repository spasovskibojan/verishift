import type { Block } from "../canonicalize.ts";
import { normalizeText } from "../normalize.ts";
import { spellingKey } from "../page-sections.ts";
import { findAmounts, type FoundAmount, parseNumber } from "./amounts.ts";

export type Period = "day" | "week" | "month" | "year";
export type Billing = "monthly" | "yearly";

export interface Fact {
  // "first_month": an offer that ends. "trial_credit": money to try the product. Both are not the price of a plan.
  kind: "price" | "first_month" | "limit" | "trial_credit";
  // As on the page. Null when the text doesn't say it clearly.
  plan: string | null;
  value: number;
  // A currency such as "USD", or what a limit counts, such as "credits".
  unit: string;
  per: Period | null;
  billed: Billing | null;
  // "$20 per user" and "$20" for everyone are two different prices.
  isPerSeat: boolean;
  // The line that says it.
  line: string;
}

const PLAN_LINE = /^(?:free|hobby|starter|basic|essentials?|standard|plus|pro|professional|premium|growth|scale|teams?|business|enterprise|ultimate)(?: plan)?$/i;
const FREE_PLAN = /^free\b/i;
// Headings of lists and add-ons.
const NOT_A_PLAN = /\b(?:compare|comparison|plans|pric(?:e|es|ing)|costs?|credits?|extra|add-?ons?|total|usage|included)\b/i;
// A longer line is a sentence, which can be about any plan.
const MAX_LINE_LENGTH = 90;
// How far before an amount its label can stand.
const LABEL_REACH = 30;

const PER_MONTH = /(?:\/|\bper\b|\ba\b|\beach\b) ?(?:month|mo)(?!\p{L})/iu;
const PER_YEAR = /(?:\/|\bper\b|\ba\b|\beach\b) ?(?:year|yr)(?!\p{L})/iu;
const PER_SEAT = /(?:\/|\bper\b|\ba\b|\beach\b) ?(?:active )?(?:user|seat|member|agent|learner|editor|person|licen[cs]e)(?!\p{L})/iu;
const BILLED_YEARLY = /billed (?:annually|yearly)|(?:annual|yearly) billing/i;
const BILLED_MONTHLY = /billed monthly|monthly billing/i;
const FIRST_MONTH = /\bfirst (?:month|\d+ months)\b/i;
const DISCOUNT = /% off\b/i;
// "$49" and "/ user / month" often stand on two lines.
const CONTINUES_PRICE = /^(?:\/|per\b|flat\b)/i;
const BILLING_AFTER_PRICE = /^.{0,30}\bbilled (?:monthly|annually|yearly)/i;
// "regular price $20", "save $40", "Add WhatsApp +$100" and "500 credits, $299" are not the price of the plan.
const NOT_THE_PLAN_BEFORE = /\d|\+ ?$|\b(?:regular|was|instead|save|saves|worth|extra|additional|add|add-?on|up to|value|credits?)\b|\badditional/iu;
const NOT_THE_PLAN_AFTER = /^\s*of\b|\b(?:extra|additional|add-?on|credits?)\b/i;

const LIMIT = /(?<![\d.,+\p{Sc}]|\p{Sc} )(\d[\d.,]{0,15}(?<![.,])) ?([km](?!\p{L}))?\+? ?(?:[\p{L}-]{1,20} ){0,2}?(credit|seat|user|member)s?(?!\p{L})(.{0,12})/iu;
const NOT_A_LIMIT = /\b(?:extra|additional|per \d|for every|each)\b/i;
const LIMIT_PERIOD = /^ ?(?:\/|per|a) ?(day|week|month|mo|year|yr)(?!\p{L})/iu;
const PERIODS: Record<string, Period> = { day: "day", week: "week", month: "month", mo: "month", year: "year", yr: "year" };
const THOUSANDS: Record<string, number> = { k: 1_000, m: 1_000_000 };

const TRIAL_CREDIT = /\btrial\b.{0,60}?\bwith\b/i;
const IS_CREDIT = /^ ?(?:of|in)\b.{0,40}\b(?:credits?|usage|tokens?)\b/i;

// Reads what a page says about its plans, line by line. What isn't clear is left out.
export function readFacts(blocks: readonly Block[], planNames: ReadonlySet<string>): Fact[] {
  let previousHeading = "";
  const facts = blocks.flatMap((block): Fact[] => {
    const heading = normalizeText(block.heading);
    const lines = normalizeText(block.text).split("\n").filter(Boolean);
    const isPlan = (name: string) => planNames.has(planKey(name));
    const above = previousHeading;
    previousHeading = heading;

    const credits = lines.flatMap(trialCredits);
    if (isPlan(heading) && isOnePlan(heading, lines)) return [...readSection(heading, lines, isPlan), ...credits];
    // The price itself can be a heading, right under the heading with the name of the plan.
    if (findAmounts(heading).length > 0) return [...(isPlan(above) ? readSection(above, [heading], isPlan) : []), ...credits];
    return [...readSection(null, lines, isPlan), ...credits];
  });
  return withKnownBilling(facts.map(withoutWrongPlan));
}

// A free plan has no price, so the amount belongs to another plan that we can't name.
function withoutWrongPlan(fact: Fact): Fact {
  const isWrong = fact.plan !== null && FREE_PLAN.test(fact.plan) && fact.value > 0 && (fact.kind === "price" || fact.kind === "first_month");
  return isWrong ? { ...fact, plan: null } : fact;
}

// A price that is "billed yearly" in one place of the page is so in the others too.
function withKnownBilling(facts: Fact[]): Fact[] {
  const keyOf = ({ kind, plan, value, unit, per }: Fact) => JSON.stringify([kind, plan && planKey(plan), value, unit, per]);
  const billings = new Map<string, Set<Billing>>();
  for (const fact of facts) {
    if (!fact.billed) continue;
    const known = billings.get(keyOf(fact));
    if (known) known.add(fact.billed);
    else billings.set(keyOf(fact), new Set([fact.billed]));
  }
  return facts.map((fact) => {
    const known = [...(billings.get(keyOf(fact)) ?? [])];
    return fact.billed || known.length !== 1 ? fact : { ...fact, billed: known[0]! };
  });
}

function isOnePlan(heading: string, lines: string[]): boolean {
  return PLAN_LINE.test(heading) || (!NOT_A_PLAN.test(heading) && !lines.some((line) => PLAN_LINE.test(line)));
}

export function planKey(name: string): string {
  return spellingKey(name).replace(/ plan$/, "");
}

function readSection(owner: string | null, lines: string[], isPlan: (line: string) => boolean): Fact[] {
  const facts: Fact[] = [];
  const isName = (line = "") => owner === null && (PLAN_LINE.test(line) || isPlan(line));
  let plan = owner;
  // Set when the billing stands before the prices, as in "Billed yearly", "$49".
  let billed: Billing | null = null;
  let isOfferNext = false;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (isName(line)) {
      // In a list of names nobody knows which price belongs to which name.
      plan = isName(lines[index - 1]) || isName(lines[index + 1]) ? null : line;
      isOfferNext = false;
      continue;
    }
    if (line.length > MAX_LINE_LENGTH) continue;
    const amounts = findAmounts(line);
    if (amounts.length === 0) {
      billed = billingOf(line) ?? billed;
      const limit = readLimit(line);
      if (limit) facts.push({ ...limit, plan, line });
      continue;
    }

    const parts = [line];
    while (isContinuation(lines[index + 1], billed)) parts.push(lines[++index]!);
    const prices = readPrices(parts, billed, isOfferNext);
    isOfferNext = prices.isOfferNext;
    facts.push(...prices.facts.map((fact) => ({ ...fact, plan })));
    if (/^\W*billed/i.test(line)) billed = billingOf(line);
    // "$18 per month" and then "$216 billed yearly".
    const latest = facts.at(-1);
    if (prices.isYearlyTotal && latest?.kind === "price" && latest.per === "month" && latest.plan === plan) latest.billed ??= "yearly";
  }
  return facts;
}

function isContinuation(line: string | undefined, billed: Billing | null): line is string {
  if (!line || line.length > MAX_LINE_LENGTH) return false;
  return CONTINUES_PRICE.test(line) || (billed === null && findAmounts(line).length === 0 && BILLING_AFTER_PRICE.test(line));
}

type PriceFact = Omit<Fact, "plan">;

// Reads the lines of one price as one text.
function readPrices(parts: string[], billed: Billing | null, isOffer: boolean): { facts: PriceFact[]; isOfferNext: boolean; isYearlyTotal: boolean } {
  const text = parts.join(" ");
  const facts: PriceFact[] = [];
  let isOfferNext = false;
  let isYearlyTotal = false;
  const amounts = findAmounts(text);
  const isClear = isClearAmount(text, amounts);
  for (const [index, { value, currency, start, end }] of amounts.entries()) {
    const label = text.slice(Math.max(amounts[index - 1]?.end ?? 0, start - LABEL_REACH), start);
    const rest = text.slice(end, amounts[index + 1]?.start);
    if (!isClear(index) || NOT_THE_PLAN_BEFORE.test(label) || NOT_THE_PLAN_AFTER.test(rest)) continue;

    const fact = { value, unit: currency, billed: billingOf(rest) ?? billed, isPerSeat: PER_SEAT.test(rest), line: partAt(parts, start) };
    if (FIRST_MONTH.test(rest) && DISCOUNT.test(rest)) {
      // "$22 First month 50% off" is the usual price, and the next one is the offer.
      facts.push({ ...fact, kind: "price", per: "month" });
      isOfferNext = true;
    } else if (FIRST_MONTH.test(rest) || isOffer) facts.push({ ...fact, kind: "first_month", per: "month" });
    else if (PER_MONTH.test(rest)) facts.push({ ...fact, kind: "price", per: "month" });
    else if (BILLED_YEARLY.test(rest) || (BILLED_YEARLY.test(label) && PER_YEAR.test(rest))) {
      isYearlyTotal = true;
      const latest = facts.at(-1);
      if (latest?.per === "month") latest.billed ??= "yearly";
    } else facts.push({ ...fact, kind: "price", per: PER_YEAR.test(rest) ? "year" : null });
  }
  return { facts, isOfferNext, isYearlyTotal };
}

function partAt(parts: string[], position: number): string {
  let end = -1;
  return parts.find((part) => (end += part.length + 1) > position)!;
}

// "$19 $14" is an old price that is crossed out and the new one. "$14 $19" can mean anything, and so can three prices.
function isClearAmount(text: string, amounts: FoundAmount[]): (index: number) => boolean {
  const isJoined = (index: number) => index > 0 && index < amounts.length && !/\S/.test(text.slice(amounts[index - 1]!.end, amounts[index]!.start));
  return (index) => {
    if (isJoined(index + 1)) return false;
    if (!isJoined(index)) return true;
    const [crossedOut, amount] = [amounts[index - 1]!, amounts[index]!];
    return !isJoined(index - 1) && crossedOut.currency === amount.currency && crossedOut.value > amount.value;
  };
}

// Null also when a text names both.
function billingOf(text: string): Billing | null {
  const [isYearly, isMonthly] = [BILLED_YEARLY.test(text), BILLED_MONTHLY.test(text)];
  if (isYearly === isMonthly) return null;
  return isYearly ? "yearly" : "monthly";
}

function readLimit(line: string): Omit<Fact, "plan" | "line"> | null {
  const match = LIMIT.exec(line);
  if (!match || NOT_A_LIMIT.test(line)) return null;
  const [, number, factor = "", unit, rest] = match;
  const value = parseNumber(number!);
  if (value === null) return null;
  const period = LIMIT_PERIOD.exec(rest!)?.[1]!;
  return {
    kind: "limit",
    value: value * (THOUSANDS[factor.toLowerCase()] ?? 1),
    unit: `${unit!.toLowerCase()}s`,
    per: PERIODS[period?.toLowerCase()] ?? null,
    billed: null,
    isPerSeat: false,
  };
}

function trialCredits(line: string): Fact[] {
  if (!TRIAL_CREDIT.test(line)) return [];
  return findAmounts(line)
    .filter(({ end }) => IS_CREDIT.test(line.slice(end)))
    .map(({ value, currency }) => ({ kind: "trial_credit", plan: null, value, unit: currency, per: null, billed: null, isPerSeat: false, line }));
}
