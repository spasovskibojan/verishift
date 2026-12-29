import type { Block } from "../canonicalize.ts";
import { normalizeText } from "../normalize.ts";
import { planNamesOf } from "../page-sections.ts";
import { findAmounts } from "./amounts.ts";
import { type Fact, planKey, readFacts } from "./facts.ts";

export interface PriceClaim {
  // "billing_switch": the page shows another billing now, so the two prices can't be compared.
  kind: "price" | "billing_switch" | "first_month" | "limit" | "trial_credit";
  plan: string | null;
  // One of them is missing when an offer started or ended.
  before: ClaimedValue | null;
  after: ClaimedValue | null;
}

export type ClaimedValue = Omit<Fact, "kind" | "plan">;

// What changed in the prices and limits of the plans, without an LLM. A claim needs one old and one new value of the
// same plan, period and billing, the old one must be gone from the page, and the new one must not have been there.
// Otherwise nothing is claimed: no claim is better than a wrong one.
export function extractClaims(before: readonly Block[], after: readonly Block[]): PriceClaim[] {
  const planNames = new Set(planNamesOf([...before, ...after]).map(planKey));
  const [olds, news] = [readFacts(before, planNames), readFacts(after, planNames)];
  const [oldPage, newPage] = [valuesOf(before, olds), valuesOf(after, news)];
  const isGone = (fact: Fact) => !newPage.has(valueKey(fact));
  const isNew = (fact: Fact) => !oldPage.has(valueKey(fact));

  const isOld = new Set(olds);
  const claims: PriceClaim[] = [];
  for (const facts of groupBy([...olds, ...news], ({ kind, plan, unit }) => JSON.stringify([kind, plan && planKey(plan), unit])).values()) {
    const { kind, plan } = facts[0]!;
    if (plan === null && kind !== "trial_credit") continue;
    const own = [facts.filter((fact) => isOld.has(fact)), facts.filter((fact) => !isOld.has(fact))] as const;
    claims.push(...(kind === "price" ? comparePrices(...own, isGone, isNew) : compareValues(kind, ...own, isGone, isNew)));
  }
  const isToggle = couldBeOtherBilling(claims, olds, news, [...before, ...after]);
  return isToggle ? claims.filter((claim) => !isUnlabelled(claim)) : claims;
}

// Yearly billing is 10 to 50% cheaper. When a page offers it without a label, and prices move the same way by that much,
// the page may only show the other billing first. That would move most plans, so it isn't so when more plans kept theirs.
const YEARLY = /\b(?:annual(?:ly)?|yearly)\b/i;
const LARGEST_YEARLY_DISCOUNT = 0.5;

function couldBeOtherBilling(claims: PriceClaim[], olds: Fact[], news: Fact[], blocks: readonly Block[]): boolean {
  const moved = new Set(claims.filter(isUnlabelled).map(({ plan }) => planKey(plan!)));
  if (plansThatKeptTheirPrices(olds, news, moved).size > moved.size) return false;
  const ratios = claims.filter(isUnlabelled).map(({ before, after }) => after!.value / before!.value);
  const isDiscount = (ratio: number) => ratio < 1 && ratio >= LARGEST_YEARLY_DISCOUNT;
  const isSameWay = ratios.every(isDiscount) || ratios.every((ratio) => isDiscount(1 / ratio));
  return ratios.length > 0 && isSameWay && blocks.some(({ heading, text }) => YEARLY.test(heading) || YEARLY.test(text));
}

function plansThatKeptTheirPrices(olds: Fact[], news: Fact[], moved: ReadonlySet<string>): Set<string> {
  const isPaid = ({ kind, plan, value, billed }: Fact) => kind === "price" && plan !== null && value > 0 && billed === null;
  const pricesByPlan = (facts: Fact[]) => groupBy(facts.filter(isPaid), ({ plan }) => planKey(plan!));
  const pricesOf = (facts: Fact[] = []) => [...new Set(facts.map(({ value }) => value))].sort((a, b) => a - b).join();
  const newPrices = pricesByPlan(news);
  const kept = [...pricesByPlan(olds)].filter(([plan, facts]) => !moved.has(plan) && pricesOf(facts) === pricesOf(newPrices.get(plan)));
  return new Set(kept.map(([plan]) => plan));
}

function isUnlabelled({ kind, before }: PriceClaim): boolean {
  return kind === "price" && before?.billed === null;
}

type Test = (fact: Fact) => boolean;

function comparePrices(olds: Fact[], news: Fact[], isGone: Test, isNew: Test): PriceClaim[] {
  const claims: PriceClaim[] = [];
  const offerKey = ({ per, billed, isPerSeat }: Fact) => JSON.stringify([per, billed, isPerSeat]);
  const newByOffer = groupBy(news, offerKey);
  for (const [offer, facts] of groupBy(olds, offerKey)) {
    const [old, next] = changedPair(facts, newByOffer.get(offer) ?? []);
    // Without a period nobody knows what is compared.
    if (old?.per && next && isGone(old) && isNew(next)) claims.push(claimOf("price", old, next));
  }
  if (claims.length > 0) return claims;

  const isAmong = (facts: Fact[]) => (fact: Fact) => facts.some(({ value }) => value === fact.value);
  const [old, next] = [onlyValue(olds), onlyValue(news.filter((fact) => !isAmong(olds)(fact)))];
  return old && next && old.billed !== next.billed ? [claimOf("billing_switch", old, next)] : [];
}

function compareValues(kind: Exclude<Fact["kind"], "price">, olds: Fact[], news: Fact[], isGone: Test, isNew: Test): PriceClaim[] {
  const [old, next] = [onlyValue(olds), onlyValue(news)];
  if (old && next) return isGone(old) && isNew(next) ? [claimOf(kind, old, next)] : [];
  if (kind !== "first_month") return [];
  if (next && olds.length === 0 && isNew(next)) return [claimOf(kind, null, next)];
  return old && news.length === 0 && isGone(old) ? [claimOf(kind, old, null)] : [];
}

function claimOf(kind: PriceClaim["kind"], old: Fact | null, next: Fact | null): PriceClaim {
  return { kind, plan: (next ?? old)!.plan, before: old && claimedValue(old), after: next && claimedValue(next) };
}

function claimedValue({ value, unit, per, billed, isPerSeat, line }: Fact): ClaimedValue {
  return { value, unit, per, billed, isPerSeat, line };
}

// The old and the new price of one offer. A plan can show two, such as a monthly and a yearly one without labels. Then
// one of them has to stay.
function changedPair(olds: Fact[], news: Fact[]): [Fact | null, Fact | null] {
  const only = [onlyValue(olds), onlyValue(news)] as const;
  if (only[0] && only[1]) return [...only];
  const [oldValues, newValues] = [new Set(olds.map(({ value }) => value)), new Set(news.map(({ value }) => value))];
  if (oldValues.size !== 2 || newValues.size !== 2) return [null, null];
  const gone = olds.filter(({ value }) => !newValues.has(value));
  const added = news.filter(({ value }) => !oldValues.has(value));
  return [onlyValue(gone), onlyValue(added)];
}

// The fact when all say the same, otherwise null.
function onlyValue(facts: Fact[]): Fact | null {
  const [first] = facts;
  return first && facts.every(({ value, per }) => value === first.value && per === first.per) ? first : null;
}

// Every amount of the page counts, also the ones that belong to no plan.
function valuesOf(blocks: readonly Block[], facts: Fact[]): Set<string> {
  const amounts = blocks.flatMap(({ heading, text }) => findAmounts(normalizeText(`${heading}\n${text}`)).map(({ value, currency }) => valueKey({ value, unit: currency, per: null })));
  return new Set([...amounts, ...facts.filter(({ kind }) => kind === "limit").map(valueKey)]);
}

// An amount is the same with any period, but "100 credits a day" is not "100 credits a month".
function valueKey({ value, unit, per, kind }: Pick<Fact, "value" | "unit" | "per"> & { kind?: Fact["kind"] }): string {
  return JSON.stringify([value, unit, kind === "limit" ? per : null]);
}

function groupBy<Item>(items: readonly Item[], keyOf: (item: Item) => string): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const group = groups.get(keyOf(item));
    if (group) group.push(item);
    else groups.set(keyOf(item), [item]);
  }
  return groups;
}
