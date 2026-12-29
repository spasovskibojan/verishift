import { CURRENCY_CODE as CODE, CURRENCY_SYMBOL as SYMBOL } from "../currency.ts";

export interface FoundAmount {
  value: number;
  currency: string;
  // Where it stands in the text.
  start: number;
  end: number;
}

const NUMBER = String.raw`\d[\d.,]{0,15}(?<![.,])`;
// "$5b" is a valuation and "$36k" is rounded: neither is the exact price of a plan.
const NOT_ROUNDED = String.raw`(?!\d|[.,]\d|\s?(?:[Mm]illion|[Bb]illion|[KkMmBb]n?(?!\p{L})))`;
const AMOUNT = new RegExp(
  String.raw`(?<prefix>(?:(?<!\p{L})\p{Lu}{1,2})?${SYMBOL}|(?<!\p{L})${CODE}\.?)\s?(?<number>${NUMBER})${NOT_ROUNDED}` +
    String.raw`|(?<!${SYMBOL}\s?)(?<![\d.,])(?<numberFirst>${NUMBER})\s?(?<suffix>${SYMBOL}(?!\s?\d)|${CODE}(?!\p{L}))`,
  "gu",
);
const CURRENCIES: Record<string, string> = { $: "USD", US$: "USD", "€": "EUR", "£": "GBP" };

export function findAmounts(text: string): FoundAmount[] {
  return [...text.matchAll(AMOUNT)].flatMap((match) => {
    const { prefix, number, numberFirst, suffix } = match.groups!;
    const value = parseNumber((number ?? numberFirst)!);
    if (value === null) return [];
    const sign = (prefix ?? suffix)!.replace(/\.$/, "");
    return [{ value, currency: CURRENCIES[sign] ?? sign, start: match.index, end: match.index + match[0].length }];
  });
}

// Null for "1.250", which is a thousand in some countries and a little more than one in others.
export function parseNumber(text: string): number | null {
  if (/^\d{1,3}(?:,\d{3})*(?:\.\d+)?$|^\d+(?:\.\d+)?$/.test(text)) {
    return /^[1-9]\d{0,2}\.\d{3}$/.test(text) ? null : Number(text.replaceAll(",", ""));
  }
  if (/^\d{1,3}(?:\.\d{3})*,\d{1,2}$|^\d+,\d{1,2}$/.test(text)) return Number(text.replaceAll(".", "").replace(",", "."));
  return null;
}
