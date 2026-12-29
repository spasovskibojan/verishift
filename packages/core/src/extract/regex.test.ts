import { describe, expect, it } from "vitest";
import type { Block } from "../canonicalize.ts";
import { extractClaims, type PriceClaim } from "./regex.ts";

const block = (heading: string, ...lines: string[]): Block => ({ heading, text: lines.join("\n") });
const plan = (...lines: string[]) => [block("Pro", ...lines)];

// "price: Pro 20 USD/month → 25 USD/month", with the billing when the page names it.
function shown({ kind, plan: name, before, after }: PriceClaim): string {
  const value = (side: PriceClaim["before"]) =>
    side ? `${side.value} ${side.unit}${side.per ? `/${side.per}` : ""}${side.billed ? ` ${side.billed}` : ""}` : "nothing";
  return `${kind}: ${name ?? "-"} ${value(before)} → ${value(after)}`;
}

type Case = [name: string, before: Block[], after: Block[], claims: string[]];

// Pairs from real pages, with invented companies.
describe("extractClaims: pairs that were read by hand", () => {
  it.each<Case>([
    ["1 a yearly price that became a monthly one", plan("$16", "flat per month, billed yearly"), plan("$20", "flat per month"),
      ["billing_switch: Pro 16 USD/month yearly → 20 USD/month"]],
    ["2 the billing in the line before the price", plan("PriceBilled annually", "$166/mo"), plan("PriceBilled monthly", "$200/mo"),
      ["billing_switch: Pro 166 USD/month yearly → 200 USD/month monthly"]],
    ["3 the old price is still there as the yearly one", plan("$39", "per user"),
      [block("Pro", "$49", "/ user / mo", "billed monthly"), block("Pro", "$39", "/ user / mo", "billed annually")],
      ["billing_switch: Pro 39 USD → 49 USD/month monthly"]],
    ["4 another example in a calculator", [block("Pro", "€24/month"), block("Your total", "Pro", "€29")], [block("Pro", "€24/month"), block("Your total", "Pro", "€24")], []],
    ["5 a yearly price that became an unknown one", [block("Pro", "For teams"), block("$269 /month", "Billed yearly")], plan("$329/month"), []],
    ["6 a lower price", plan("$7.99 / month"), plan("$4.99 / month"), ["price: Pro 7.99 USD/month → 4.99 USD/month"]],
    ["7 one price that became two", plan("$249.99 / month"), plan("$99.99 / month: 5x higher usage limits", "$199.99 / month: 20x higher usage limits"), []],
    ["8 other spaces", plan("$4.99 / month"), plan("$4.99/ month"), []],
    ["9 other words", plan("$20 per user per month"), plan("$20 /month per user"), []],
    ["10 a longer unit", plan("$19.99 /mo"), plan("$19.99/month"), []],
    ["11 a new offer for the first month", plan("$6per month"), plan("$6 First month 83% off", "$1per month"),
      ["first_month: Pro nothing → 1 USD/month"]],
    ["12 the same offer in other words", plan("$22 First month 50% off", "$11per month"), plan("$11first month", "Then $22 per month"), []],
    ["13 a lower price with an offer", plan("$29 per month"), plan("$19 $9 first month per month", "then $19 per month"),
      ["price: Pro 29 USD/month → 19 USD/month", "first_month: Pro nothing → 9 USD/month"]],
    ["14 a price next to a crossed out one", plan("$18 per month", "$29Billed yearly."), plan("$19 $14 per month", "$168 billed yearly"),
      ["price: Pro 18 USD/month yearly → 14 USD/month yearly"]],
    ["15 the currency behind the number", plan("20€/mo, billed annually", "2.5K"), plan("20€/mo, billed annually", "2.5Kworkflow executionswith unlimited steps"), []],
    ["16 fewer credits with another name", plan("2,300 AI credits/month"), plan("1,600 Assistant credits/month"),
      ["limit: Pro 2300 credits/month → 1600 credits/month"]],
    ["17 a limit for another period", plan("100 credits a day"), plan("1,000 credits a month"), ["limit: Pro 100 credits/day → 1000 credits/month"]],
    ["18 less money to try", [block("Can I try it?", "The free trial of Pro comes with $20 of token credits")], [block("Can I try it?", "We offer a 14-day free trial of Pro with $5 of model usage")],
      ["trial_credit: - 20 USD → 5 USD"]],
    ["19 a valuation", [block("", "Employees sell shares at a $5b valuation."), ...plan("$20/mo")], plan("$20/mo"), []],
    ["20 the monthly and the yearly price in another order", plan("€40 €32", "per month, billed annually"), plan("€32€40", "per month, billed annually"), []],
  ])("%s", (_name, before, after, claims) => {
    const found = extractClaims(before, after).map(shown);
    // The case only says that the two prices are not one change.
    if (_name.startsWith("5 ")) expect(found.filter((claim) => claim.startsWith("price"))).toEqual(claims);
    else expect(found).toEqual(claims);
  });
});

describe("extractClaims: no claim is better than a wrong one", () => {
  it.each<[name: string, before: Block[], after: Block[]]>([
    ["the same price in a new plan", [block("Pro", "$20/mo"), block("Team", "$40/mo")], [block("Pro", "$40/mo"), block("Team", "$60/mo")]],
    ["prices without a plan", [block("Our prices", "$20/mo")], [block("Our prices", "$25/mo")]],
    ["prices under a list of names", [block("Compare", "Pro", "Team", "$20/mo", "$40/mo")], [block("Compare", "Pro", "Team", "$25/mo", "$45/mo")]],
    ["a price without a period", plan("$20"), plan("$25")],
    ["a price for a year next to one for a month", plan("$20/mo"), plan("$200/year")],
    ["another currency", plan("$20/mo"), plan("€25/mo")],
    ["a price for each user next to one for all", plan("$20 per user/month"), plan("$99/month")],
    ["what you save", plan("$20/mo", "Save $40/year"), plan("$20/mo", "Save $60/year")],
    ["an extra seat", plan("$20/mo", "$5/mo per extra seat"), plan("$20/mo", "$6/mo per extra seat")],
    ["the size of an add-on", plan("$20/mo", "500 credits, $29/month"), plan("$20/mo", "500 credits, $39/month")],
    ["a sentence", plan("$20/mo", `Teams save a lot of time${" and money".repeat(8)} for $30/mo`), plan("$20/mo", `Teams save a lot of time${" and money".repeat(8)} for $35/mo`)],
    ["a number that two countries read differently", plan("€1.250/mo"), plan("€1.350/mo")],
    ["all prices as if the yearly billing came first",
      [block("Pro", "$20/mo"), block("Team", "$50/mo"), block("Questions", "Yearly plans are cheaper.")],
      [block("Pro", "$16/mo"), block("Team", "$40/mo"), block("Questions", "Yearly plans are cheaper.")]],
    ["both prices of a plan that has two", plan("$16/mo", "$20/mo"), plan("$18/mo", "$24/mo")],
    ["paid prices under a free plan", [block("Free", "$0/mo", "$20/mo")], [block("Free", "$0/mo", "$25/mo")]],
    ["one paid price under a free plan", [block("Free plan", "$20/mo")], [block("Free plan", "$25/mo")]],
    ["an add-on whose label sticks to its name", plan("AdditionalStarts at $1/month"), plan("AdditionalStarts at $2/month")],
    ["another billing where new prices equal old ones",
      [block("Basic", "$40/mo", "$32/mo", "$25/mo"), block("Pro", "$100/mo", "$80/mo", "$60/mo"), block("Team", "$450/mo"), block("Questions", "Yearly plans are cheaper.")],
      [block("Basic", "$32/mo", "$25.60/mo", "$20/mo"), block("Pro", "$80/mo", "$64/mo", "$48/mo"), block("Team", "$360/mo"), block("Questions", "Yearly plans are cheaper.")]],
    ["one of three prices of a plan", plan("$10/mo", "$20/mo", "$50/mo"), plan("$10/mo", "$20/mo", "$60/mo")],
    ["most prices lower, as with the yearly billing",
      [block("Basic", "$5/mo"), block("Pro", "$20/mo"), block("Team", "$50/mo"), block("Questions", "Yearly plans are cheaper.")],
      [block("Basic", "$5/mo"), block("Pro", "$16/mo"), block("Team", "$40/mo"), block("Questions", "Yearly plans are cheaper.")]],
    ["credits for an add-on", plan("100 credits/month", "Extra 50 credits/month"), plan("100 credits/month", "Extra 60 credits/month")],
  ])("%s", (_name, before, after) => {
    for (const claims of [extractClaims(before, after), extractClaims(after, before)]) {
      expect(claims.filter(({ kind }) => kind === "price" || kind === "limit")).toEqual([]);
    }
  });
});

describe("extractClaims", () => {
  it("names the plan, the values and the lines", () => {
    expect(extractClaims(plan("$1,020.50 per seat per month"), plan("$1,100 per seat per month"))).toEqual([
      {
        kind: "price",
        plan: "Pro",
        before: { value: 1020.5, unit: "USD", per: "month", billed: null, isPerSeat: true, line: "$1,020.50 per seat per month" },
        after: { value: 1100, unit: "USD", per: "month", billed: null, isPerSeat: true, line: "$1,100 per seat per month" },
      },
    ]);
  });

  it("names the line that has the number when a price goes on in the next line", () => {
    const old = plan("$8 plus tax", "per user/month, $96 billed yearly");
    const [claim] = extractClaims(old, plan("$8 plus tax", "per user/month, $96 billed yearly", "$10 plus tax", "per user/month, billed monthly"));
    expect(claim).toMatchObject({ kind: "billing_switch", before: { value: 8, line: "$8 plus tax" }, after: { value: 10, line: "$10 plus tax" } });

    const [joined] = extractClaims(old, plan("$8 plus tax", "per user/month, $96 billed yearly $10 plus tax per user/month, billed monthly"));
    expect(joined?.after).toMatchObject({ value: 10, line: expect.stringContaining("$10") });
  });

  it("finds a plan in a line before its price, and prices for a year", () => {
    const page = (price: string) => [block("Compare plans", "Starter", "$9/mo", "Business", price)];
    expect(extractClaims(page("$200 / year"), page("$250 / year")).map(shown)).toEqual(["price: Business 200 USD/year → 250 USD/year"]);
  });

  it("finds a price in a heading under the name of its plan", () => {
    const page = (price: string) => [block("Pro", "For teams"), block(`${price} /month`, "")];
    expect(extractClaims(page("$49"), page("$19")).map(shown)).toEqual(["price: Pro 49 USD/month → 19 USD/month"]);
  });

  it("keeps the monthly and the yearly price apart", () => {
    const page = (monthly: string, yearly: string) => plan("Billed monthly", `${monthly}/mo`, "Billed yearly", `${yearly}/mo`);
    expect(extractClaims(page("$20", "$16"), page("$25", "$21")).map(shown)).toEqual([
      "price: Pro 20 USD/month monthly → 25 USD/month monthly",
      "price: Pro 16 USD/month yearly → 21 USD/month yearly",
    ]);
  });

  it("believes unlabelled prices that move in both directions", () => {
    const page = (pro: string, team: string) => [block("Pro", `${pro}/mo`), block("Team", `${team}/mo`), block("Questions", "Yearly plans are cheaper.")];
    expect(extractClaims(page("$20", "$50"), page("$24", "$45"))).toHaveLength(2);
  });

  it("believes a new price when more plans kept theirs, so no other billing is shown", () => {
    const page = (pro: string) => [block("Pro", `${pro}/mo`), block("Team", "$50/mo"), block("Business", "$90/mo"), block("Questions", "Yearly plans are cheaper.")];
    expect(extractClaims(page("$20"), page("$25")).map(shown)).toEqual(["price: Pro 20 USD/month → 25 USD/month"]);
  });

  it("finds the price that changed in a plan that has two", () => {
    expect(extractClaims(plan("$16/mo", "$20/mo"), plan("$16/mo", "$22/mo")).map(shown)).toEqual(["price: Pro 20 USD/month → 22 USD/month"]);
  });

  it("finds nothing in two equal pages", () => {
    const page = [...plan("$20/mo", "500 credits a month"), block("Team", "$40/mo", "First month $1")];
    expect(extractClaims(page, structuredClone(page))).toEqual([]);
  });

  it.each([
    ["digits", "1".repeat(1_000_000)],
    ["prices", "$1 ".repeat(300_000)],
    ["short lines", "$1/mo\n5 seats\n".repeat(100_000)],
    ["spaces", `trial${" ".repeat(1_000_000)}with`],
  ])("stays fast with very many %s", (_name, text) => {
    const start = performance.now();
    extractClaims(plan(text), plan(`${text}\n$2/mo`));
    expect(performance.now() - start).toBeLessThan(3_000);
  });
});
