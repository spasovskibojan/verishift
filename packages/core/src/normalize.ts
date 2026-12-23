const MONTH =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?";
const DAY = "\\d{1,2}(?:st|nd|rd|th)?";
const YEAR = "(?:19|20)\\d{2}";

const DATES = [
  new RegExp(`\\b${YEAR}-\\d{2}-\\d{2}(?:T[\\d:.]+(?:Z|[+-]\\d{2}:?\\d{2})?)?`, "g"),
  new RegExp(`\\b\\d{1,2}[./]\\d{1,2}[./]${YEAR}\\b`, "g"),
  new RegExp(`\\b${MONTH} ${DAY},? ${YEAR}\\b`, "g"),
  new RegExp(`\\b${DAY} ${MONTH},? ${YEAR}\\b`, "g"),
  new RegExp(`\\b${MONTH},? ${YEAR}\\b`, "g"),
  new RegExp(`(?:©|\\(c\\))\\s*${YEAR}(?:\\s?[-–]\\s?${YEAR})?`, "gi"),
  /\b\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AP]M)?(?:\s(?:UTC|GMT|CET|EST|PST))?\b/g,
  /\b\d+ (?:second|minute|hour|day|week|month|year)s? ago\b/gi,
];

// Only phrases that praise the product. "Up to 10,000 users" is a limit and must survive.
const COUNT = "\\d[\\d.,]*\\s?(?:k|m|million|thousand)?\\+?";
const AUDIENCE =
  "(?:teams|companies|customers|users|developers|businesses|creators|people|professionals|organi[sz]ations|startups|brands|agencies|marketers|freelancers)";
const COUNTERS = [
  new RegExp(
    `\\b((?:join|trusted by|used by|loved by|chosen by)(?: the)?(?: over| more than)?) ${COUNT}((?: [\\w-]+){0,3} ${AUDIENCE})\\b`,
    "gi",
  ),
  new RegExp(`\\b(based on|from)(?: over| more than)? ${COUNT}( (?:reviews|ratings))\\b`, "gi"),
  new RegExp(`()${COUNT}\\s?(★)`, "gi"),
];

// Removes the parts of a text that change without meaning anything. Only for comparing: the stored
// text keeps them, because "new prices from 1 February 2027" matters to a reader.
export function normalizeText(text: string): string {
  let normalized = text;
  for (const date of DATES) normalized = normalized.replace(date, "");
  for (const counter of COUNTERS) normalized = normalized.replace(counter, "$1$2");
  return normalized
    .split("\n")
    .map((line) => line.replace(/ {2,}/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}
