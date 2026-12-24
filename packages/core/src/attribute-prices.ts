import { CURRENCY_CODE as CODE, CURRENCY_SYMBOL as SYMBOL } from "./currency.ts";
import { decodeEntities } from "./entities.ts";

const DATA_ATTRIBUTE = /(?:"[^"]*"|'[^']*')|\sdata-([\w-]{1,40})\s*=\s*(?:"([^"]{0,40})"|'([^']{0,40})'|([^\s"'>]{1,40}))/g;
const PRICE_NAME = /price|month|year|annual/i;
const ID_NAME = /(?:^|-)id$/i;
const PRICE_VALUE = new RegExp(String.raw`^(?:${SYMBOL}|${CODE})?\s?\d[\d.,]{0,15}\s?(?:${SYMBOL}|${CODE})?$`, "u");

// Pages with a monthly/yearly switch often show one price and keep the other only in an attribute:
// <span data-monthly="59" data-annually="590">$590</span> gives "monthly 59, annually 590".
export function attributePrices(attributes: string): string {
  if (!attributes.includes("data-")) return "";
  const prices: string[] = [];
  for (const [, name, ...values] of attributes.matchAll(DATA_ATTRIBUTE)) {
    if (!name || !PRICE_NAME.test(name) || ID_NAME.test(name)) continue;
    const value = decodeEntities(values.find((text) => text !== undefined) ?? "").trim();
    if (PRICE_VALUE.test(value)) prices.push(`${name.toLowerCase()} ${value}`);
  }
  return prices.join(", ");
}
