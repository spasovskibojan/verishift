import { hasPrice } from "./quality.ts";

// Not the 4 in "Eleven v4", which is a name.
const NUMBER = /(?<!\p{L})\p{Nd}/u;
const CURRENCY = /\p{Sc}/u;
const QUOTE = /^["“”„«‘].*["“”»’]$/;
// Words about what a customer pays, gets or is limited by. Broad on purpose: a useless alert is better than a missed
// change.
const OFFER_WORDS = [
  /\b(?:trials?|free|discounts?|sale|coupon|promo(?:tion)?|code|guarantees?|money-?back|refund(?:s|ed|able)?)\b/i,
  /\b(?:unlimited|unmetered|up to|at most|max(?:imum)?|minimum|limit(?:s|ed)?|per|quota|allowance|includ(?:es?|ed|ing)|extra|additional|half|double)\b/i,
  /\b(?:credits?|overages?|bill(?:ed|ing)|charge[ds]?|seats?|subscriptions?|plans?|tiers?|pric(?:e|es|ing)|enterprise|roll(?:s|ed)? ?over|add-?ons?|top[- ]?ups?|pay[- ]as)\b/i,
  /\b(?:fees?|costs?|pa(?:y|ys|id|yments?)|cancel(?:s|led|lation)?|contracts?|commitment|monthly|yearly|annual(?:ly)?|available|expires?)\b/i,
  /\b(?:two|three|four|five|six|seven|eight|nine|ten|commercial|personal use|licen[cs]es?)\b/i,
  /^(?:yes|no|custom|full|basic|coming soon|n\/a)$/i,
];

// True when a changed line outside the plans can still mean another price, limit, trial or plan.
export function isOffer(line: string, planNames: readonly string[] = []): boolean {
  if (QUOTE.test(line)) return false;
  if (NUMBER.test(line) || CURRENCY.test(line) || !/\p{L}/u.test(line)) return true;
  return OFFER_WORDS.some((words) => words.test(line)) || planNames.some((name) => line.includes(name));
}

const MAX_BUTTON_LENGTH = 80;
const SALES_BUTTON = /(?:contact|talk to) (?:sales|us)|(?:book|get|request|schedule) a (?:demo|call)|book demo|join (?:the )?waitlist/gi;
const BUTTON =
  /sign (?:up|in)|log ?(?:in|out)|create (?:an |your )?account|get started|(?:start|buy|try(?: it)?|subscribe|upgrade) now|start building|(?:choose|select|get|buy|try) (?:the |this )?(?:plan|hobby|starter|basic|essentials?|standard|plus|pro|professional|premium|growth|scale|team|business|ultimate)(?: plan)?(?!\p{L})|learn more|read (?:more|story)|see more|view details|watch (?:the )?(?:video|demo)|subscribe|upgrade|select|discover/giu;

// "Contact sales" can replace the price of a plan, and a plan with a waitlist is not sold. There they are not only buttons.
export function isButton(line: string, isPlan: boolean): boolean {
  if (line.length > MAX_BUTTON_LENGTH || !/\p{L}/u.test(line)) return false;
  const withoutSales = line.replace(SALES_BUTTON, "");
  if (isPlan && withoutSales !== line) return false;
  return !/[\p{L}\p{N}]/u.test(withoutSales.replace(BUTTON, ""));
}

const TIME_LEFT = String.raw`\d{1,6} (?:days?|hours?|minutes?)(?:,? (?:and )?\d{1,6} (?:days?|hours?|minutes?)){0,2}|\d{1,3}d(?: \d{1,2}[hms]){1,3}`;
// "Sale ends in 3 days", but not "Links expire in 3 days", which is a limit.
const COUNTDOWN = new RegExp(
  String.raw`(?:(?:${TIME_LEFT})|\d{1,6} (?:of \d{1,6} )?(?:spots?|places?|seats?)) (?:left|remaining)\b` +
    String.raw`|(?:(?<=\b(?:offer|sale|deal|discount|promo|promotion|off)[,:;.!]? )(?:ends?|expires?)|^ends?) in (?:${TIME_LEFT})`,
  "gi",
);
const RATING =
  /(?<![\p{Sc}\d.,]|\p{Sc} )[1-5][.,]\d(?: ?\/ ?5(?![\d.,])| out of 5\b| stars?\b|(?= .{0,20}\b(?:g2|capterra|trustpilot)\b))/giu;
const RATING_COUNT = /\d[\d.,]{0,15}k?\+? (?=(?:reviews|ratings)\b)/gi;
// "2.1m+ tickets resolved", but not "1,000+ images generated" or "100+ generated images", which are limits.
const TOTAL =
  /(?:\d[\d.,]{0,15} ?(?:m|b|million|billion)\+|\d{3}k\+|\d{3},\d{3}\+|\d{1,3}(?:,\d{3}){2,4}\+?)(?= (?:\p{L}{1,20} ){1,3}(?:resolved|answered|handled|served|processed|generated|created|sent|delivered|analy[sz]ed|automated|saved|completed)\b)/giu;
const HAPPY_CUSTOMERS = /\d[\d.,]{0,15}[km]?\+?(?= (?:happy|satisfied) )/gi;
const AUDIENCE =
  /(?<=\b(?:trusted|loved|used) by (?:over |more than )?|\bjoin (?:over )?)(?:\d{1,3}(?:,\d{3}){1,3}\+?|\d[\d.,]{0,15} ?(?:k|m|million)?\+)/gi;
const ALLOWANCE = /\b(?:per|up to|includ\w+|trials?|credits?|monthly|yearly|daily|each|every|a (?:day|month|year))\b|\//i;

// Replaces numbers that move all the time and say nothing about the offer, as in "2.1m+ tickets resolved" and
// "10 of 30 spots left". Every other number stays.
export function withoutMovingNumbers(line: string): string {
  const withoutCountdown = line.replace(COUNTDOWN, "#");
  const withoutRating = withoutCountdown.replace(RATING, "#");
  const withoutCount = withoutRating === withoutCountdown ? withoutRating : withoutRating.replace(RATING_COUNT, "# ");
  if (ALLOWANCE.test(withoutCount) || hasPrice(line)) return withoutCount;
  return withoutCount.replace(TOTAL, "#").replace(HAPPY_CUSTOMERS, "#").replace(AUDIENCE, "#");
}
