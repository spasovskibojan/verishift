import { describe, expect, it } from "vitest";
import { canonicalize } from "./canonicalize.ts";
import { checkQuality, hasPrice } from "./quality.ts";
import { cpuTimeOf } from "./cpu-time.ts";

const check = (html: string) => checkQuality(canonicalize(html));
const filler = "<p>We help small teams answer customer emails faster, in every language they need.</p>".repeat(3);

describe("hasPrice", () => {
  it.each(["$20", "€20", "20€", "20 €", "1.299,00 €", "£ 9.99", "US$20", "20 USD", "USD 20", "CHF 15", "99 kr", "49 zł", "$0", "₹1,500", "$5 per 1M tokens", "Only $20. Cancel anytime", "20 euros", "20 Euro", "20 dollars", "20 US dollars", "15 pounds", "SGD 20", "20 NZD", "BRL 99", "R$ 99", "MXN 300", "Rs 500", "Rs. 1,500", "500 Rs"])(
    "finds the price in %s",
    (text) => expect(hasPrice(text)).toBe(true),
  );

  it.each(["Contact sales", "20 users", "100% free", "$ per seat", "5 krakens", "Version 2.0", "€", "20 USDC", "Raises $115 Million", "a €3.5B company", "$20M ARR", "Eurostar 20", "20 Rsync jobs", "20 eurozone countries"])(
    "finds no price in %s",
    (text) => expect(hasPrice(text)).toBe(false),
  );
});

describe("hasPrice: speed", () => {
  it("stays fast on very long numbers", () => {
    const time = cpuTimeOf(() => {
      for (const text of ["1".repeat(50_000), "1,".repeat(25_000)]) expect(hasPrice(text)).toBe(false);
    });
    expect(time).toBeLessThan(200);
  });
});

describe("checkQuality", () => {
  it("accepts a small company's page with a single price", () => {
    expect(check(`<h1>Pricing</h1><p>One plan: $9 a month.</p>${filler}`)).toEqual({ useful: true });
  });

  it("accepts a price with the currency behind it", () => {
    expect(check(`<h1>Pricing</h1><p>20€ im Monat</p>${filler}`)).toEqual({ useful: true });
  });

  it("rejects an empty JavaScript shell", () => {
    const shell = `<title>Pricing from $9</title><div id="root"></div><script>window.plans = [{ price: "$20" }]</script>`;
    expect(check(shell)).toEqual({ useful: false, reason: "no_prices" });
  });

  it("rejects a bot challenge", () => {
    const challenge = `<title>Just a moment...</title><h1>acme.com</h1><p>Verifying you are human.</p>${filler}`;
    expect(check(challenge)).toEqual({ useful: false, reason: "no_prices" });
  });

  it("rejects a page that only contains a price fragment", () => {
    expect(check("<p>$20</p>")).toEqual({ useful: false, reason: "too_short" });
  });
});
