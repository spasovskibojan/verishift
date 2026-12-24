import type { Block } from "./canonicalize.ts";
import { CURRENCY_CODE as CODE, CURRENCY_SYMBOL as SYMBOL } from "./currency.ts";

// Limited length, so thousands of digits in a row can't make the search quadratic.
const AMOUNT = String.raw`\d[\d.,]{0,20}`;
// "$115 Million" is funding or revenue, not a price.
const NOT_MILLIONS = String.raw`(?!\d|[.,]\d|\s?(?:[Mm]illion|[Bb]illion|[MB]n?(?!\p{L})))`;
const WORD = "(?:US )?(?:[Ee]uros?|[Dd]ollars?|[Pp]ounds?)";
const PRICE = new RegExp(
  String.raw`(?:${SYMBOL}|(?<!\p{L})${CODE}\.?)\s?${AMOUNT}${NOT_MILLIONS}|${AMOUNT}\s?(?:${SYMBOL}|(?:${CODE}|${WORD})(?!\p{L}))`,
  "u",
);
const MIN_TEXT_LENGTH = 200;

export type Quality = { useful: true } | { useful: false; reason: "too_short" | "no_prices" };

export function hasPrice(text: string): boolean {
  return PRICE.test(text);
}

export function checkQuality(blocks: readonly Block[]): Quality {
  const text = blocks.map((block) => `${block.heading}\n${block.text}`).join("\n");
  if (!hasPrice(text)) return { useful: false, reason: "no_prices" };
  if (text.length < MIN_TEXT_LENGTH) return { useful: false, reason: "too_short" };
  return { useful: true };
}
