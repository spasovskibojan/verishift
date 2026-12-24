import { CURRENCY_CODE, CURRENCY_SYMBOL } from "./currency.ts";

const MONTH =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?";
const DAY = "\\d{1,2}(?:st|nd|rd|th)?";
const YEAR = "(?:19|20)\\d{2}";
const WEEKDAY = "(?:\\b(?:Mon|Tue(?:s)?|Wed(?:nes)?|Thu(?:rs)?|Fri|Sat(?:ur)?|Sun)(?:day)?,? )?";
const TIME = "\\d{1,2}:\\d{2}(?::\\d{2})?(?: ?[AaPp][Mm])?(?: (?:UTC|GMT|CET|EST|PST))?\\b";
const DATE = `(?:${[
  `${YEAR}-\\d{2}-\\d{2}(?:T[\\d:.]+(?:Z|[+-]\\d{2}:?\\d{2})?)?`,
  `\\d{1,2}[./]\\d{1,2}[./]${YEAR}`,
  `${WEEKDAY}(?:${MONTH} ${DAY},?|${DAY} ${MONTH},?|${MONTH},?) ${YEAR}`,
].join("|")})(?![\\w-])`;
const AGE = "\\d+ (?:second|minute|hour|day|week|month|year)s? ago\\b";
const EVENT = "\\b(?:updated|changed|edited|modified|published|posted|released|reviewed|checked|verified|refreshed)";

// Only timestamps. "Free through Jan. 5, 2027" and "30 days ago" can be part of an offer or a limit.
const TIMESTAMPS = [
  new RegExp(`(?:©|\\(c\\))\\s*${YEAR}(?:\\s?[-–]\\s?${YEAR})?`, "gi"),
  new RegExp(`(?<=${EVENT}:?\\s(?:(?:on|at|in) )?)(?:${DATE}(?:,? (?:at )?${TIME})?|${TIME}|${AGE})`, "gi"),
  new RegExp(`(?<=\\bas of )${DATE}(?=[.)]?$)`, "gim"),
  new RegExp(`(?<=^|[·•|] ?)${AGE}$`, "gim"),
];

// Only phrases that praise the product. "Up to 10,000 users" is a limit and must survive.
const COUNT = "\\d[\\d.,]* ?(?:k|m|million|thousand)?\\+?";
// "Join 5 teams" and "500 reviews per month" are limits. Customer counts are large or rounded.
const LARGE_COUNT = "(?:\\d{1,3}(?:[.,]\\d{3})+|\\d{3,}|\\d[\\d.,]* ?(?:k|m|million|thousand)\\b|\\d+(?=\\+))\\+?";
const AUDIENCE =
  "(?:teams|companies|customers|users|developers|businesses|creators|people|professionals|organi[sz]ations|startups|brands|agencies|marketers|freelancers)";
const COUNTERS = [
  new RegExp(
    `\\b((?:join|(?<!\\bbe )(?:trusted|used|loved|chosen) by)(?: the)?(?: over| more than)?) ${LARGE_COUNT}((?: [\\w-]+){0,3} ${AUDIENCE})\\b`,
    "gi",
  ),
  new RegExp(`\\b(based on|from)(?: over| more than)? ${LARGE_COUNT}( (?:reviews|ratings))\\b(?! ?(?:per\\b|/))`, "gi"),
  new RegExp(`(?<![\\d.,]|(?:${CURRENCY_SYMBOL}|\\b${CURRENCY_CODE}) ?)()${COUNT} ?(★)`, "gi"),
];

// Removes the parts of a text that change without meaning anything. Only for comparing: the stored
// text keeps them.
export function normalizeText(text: string): string {
  let normalized = text;
  for (const timestamp of TIMESTAMPS) normalized = normalized.replace(timestamp, "");
  for (const counter of COUNTERS) normalized = normalized.replace(counter, "$1$2");
  return normalized
    .split("\n")
    .map((line) => line.replace(/ {2,}/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}
