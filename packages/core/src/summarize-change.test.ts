import { describe, expect, it } from "vitest";
import { fingerprint } from "./blocks.ts";
import { type Block, canonicalize } from "./canonicalize.ts";
import { changedSections, describeChange, summarizeChange } from "./summarize-change.ts";

const block = (heading: string, ...lines: string[]): Block => ({ heading, text: lines.join("\n") });
const pro = block("Pro", "$20", "SSO", "API");
const team = block("Team", "$40", "Audit log");
const enterprise = block("Enterprise", "Custom", "SSO", "Priority support");
// Ends the description of the plans, so what follows is not a part of it.
const between = [block("Frequently asked questions", "Ask us anything."), block("Is it safe?", "Very safe.")];
const farFromPlans = (...blocks: Block[]) => [pro, ...between, ...blocks];

type Case = [name: string, before: Block[], after: Block[]];

describe("summarizeChange: important changes", () => {
  it.each<Case>([
    ["a new price", [block("Team", "$40 per month")], [block("Team", "$45 per month")]],
    ["another currency", [block("Pro", "$20")], [block("Pro", "€20")]],
    ["a currency that the price search doesn't know", farFromPlans(block("Add-on", "฿ 200 a month")), farFromPlans(block("Add-on", "฿ 300 a month"))],
    ["a price in two lines", [block("Pay", "Starter", "$", "14", "per user")], [block("Pay", "Starter", "$", "16", "per user")]],
    ["a price replaced by contact sales", [pro, team], [pro, block("Team", "Contact sales", "Audit log")]],
    ["contact sales next to the same price", [block("Team", "$40")], [block("Team", "$40", "Contact sales")]],
    ["two swapped prices", [block("Compare", "Pro", "Team", "$20", "$40")], [block("Compare", "Pro", "Team", "$40", "$20")]],
    ["a price that moved to another section", [block("Pro", "$20", "a"), block("Info", "b")], [block("Pro", "a"), block("Info", "b", "$20")]],
    ["a new plan", [pro, team], [pro, team, enterprise]],
    ["a plan that is gone", [pro, team], [pro]],
    ["a renamed plan", [pro, team], [{ ...pro, heading: "Growth" }, team]],
    ["a feature that moved to a cheaper plan",
      [block("STARTER", "$29/ month", "Memory"), block("GROWTH", "$79/ month", "API, MCP, and CLI access")],
      [block("STARTER", "$29/ month", "Memory", "Works with Claude and ChatGPT (MCP)"), block("GROWTH", "$79/ month", "API and CLI access")]],
    ["a feature that moved with the same words",
      [pro, block("Includes", "API", "SSO"), team, block("Includes", "Logs")],
      [pro, block("Includes", "API"), team, block("Includes", "Logs", "SSO")]],
    ["a feature that is a heading and moved to another plan",
      [pro, block("Webhooks", ""), block("Backups", ""), team, block("Roles", "")],
      [pro, block("Backups", ""), team, block("Roles", ""), block("Webhooks", "")]],
    ["a feature that a plan without a price lost", [pro, enterprise], [pro, block("Enterprise", "Custom", "SSO")]],
    ["a feature that a page without headings lost", [block("", "Pro", "$20", "SSO", "API")], [block("", "Pro", "$20", "API")]],
    ["a limit without its unit", farFromPlans(block("Usage", "Projects", "3", "10")), farFromPlans(block("Usage", "Projects", "5", "10"))],
    ["a feature that is no longer available", farFromPlans(block("Usage", "MCP", "Available")), farFromPlans(block("Usage", "MCP", "Not available"))],
    ["a new row in a table of plans", [pro, team, ...between, block("Security", "Pro", "Team", "SAML")], [pro, team, ...between, block("Security", "Pro", "Team", "SAML", "SCIM")]],
    ["a limit in words", farFromPlans(block("Limits", "Unlimited projects")), farFromPlans(block("Limits", "Projects"))],
    ["swapped values under two questions about prices",
      farFromPlans(block("Questions", "What do I get for $20?", "10k+", "What do I get for $40?", "50k+")),
      farFromPlans(block("Questions", "What do I get for $20?", "50k+", "What do I get for $40?", "10k+"))],
    ["a feature with new capital letters that moved to another plan", [pro, block("Storage", "10 GB"), team], [pro, team, block("STORAGE", "10 GB")]],
    ["another period", [block("Pro", "$20 / month")], [block("Pro", "$20 / year")]],
    ["a price for each month of a longer period", [block("Pro", "$20 per month")], [block("Pro", "$20 per 3 months")]],
    ["a rounded limit", [block("Pro", "$20", "10k+ messages per month")], [block("Pro", "$20", "5k+ messages per month")]],
    ["a shorter trial", farFromPlans(block("Questions", "Starts with a 30-day free trial.")), farFromPlans(block("Questions", "Starts with a 7-day free trial."))],
    ["prices swapped next to a new button", [block("Compare", "Pro", "Team", "$20", "$40")], [block("Compare", "Pro", "Team", "$40", "$20", "Get started")]],
    ["credits that expire sooner", [block("Pro", "$20", "Credits expire in 12 months")], [block("Pro", "$20", "Credits expire in 6 months")]],
    ["a shorter trial that sounds like a countdown", [block("Pro", "$20", "Free trial ends in 14 days")], [block("Pro", "$20", "Free trial ends in 7 days")]],
    ["a discount next to a countdown", [block("Pro", "$20", "30% off, ends in 3 days")], [block("Pro", "$20", "50% off, ends in 3 days")]],
    ["a limit that sounds like a total", [block("Pro", "$20", "50k emails sent monthly")], [block("Pro", "$20", "30k emails sent monthly")]],
    ["a rounded limit that sounds like a total", [block("Pro", "$20", "1k+ images generated each month")], [block("Pro", "$20", "2k+ images generated each month")]],
    ["a total without a plus", [block("Pro", "$20", "10k messages processed")], [block("Pro", "$20", "5k messages processed")]],
    ["more storage", farFromPlans(block("Usage", "5GB storage")), farFromPlans(block("Usage", "10GB storage"))],
    ["a lower uptime", farFromPlans(block("Service", "99.9% uptime")), farFromPlans(block("Service", "99.5% uptime"))],
    ["fewer websites", farFromPlans(block("Usage", "3 websites")), farFromPlans(block("Usage", "1 website"))],
    ["a price in other digits", farFromPlans(block("Usage", "٢٠ ريال")), farFromPlans(block("Usage", "٣٠ ريال"))],
    ["a feature for more plans", farFromPlans(block("SSO", "Available on the Team plan")), farFromPlans(block("SSO", "Available on every plan"))],
    ["a coupon", farFromPlans(block("News", "Hello")), farFromPlans(block("News", "Hello", "Use code LAUNCH"))],
    ["a guarantee that is gone", farFromPlans(block("Promise", "Money-back guarantee", "Hello")), farFromPlans(block("Promise", "Hello"))],
    ["a feature far below the price of its plan",
      [pro, block("Usage", "Fair use"), block("Security", "SSO", "SCIM"), block("Support", "Chat"), team],
      [pro, block("Usage", "Fair use"), block("Security", "SSO"), block("Support", "Chat"), team]],
    ["a feature of a known plan without a price nearby", farFromPlans(block("Enterprise", "On-premise", "SSO")), farFromPlans(block("Enterprise", "SSO"))],
    ["swapped marks in a table", farFromPlans(block("SSO", "—", "✓")), farFromPlans(block("SSO", "✓", "—"))],
    ["swapped limits in a table", farFromPlans(block("Usage", "Projects", "3", "10")), farFromPlans(block("Usage", "Projects", "10", "3"))],
    ["a new row in a table of marks", farFromPlans(block("Security", "SAML", "—", "✓")), farFromPlans(block("Security", "SAML", "—", "✓", "SCIM"))],
    ["a mark that changed in a plan", [block("Pro", "$20", "SSO", "✓")], [block("Pro", "$20", "SSO", "—")]],
    ["contact sales on a page without headings", [block("", "Pro", "$20", "Team", "Contact sales")], [block("", "Pro", "$20", "Team", "Sign up")]],
    ["a feature of a plan that stands before the first price", [block("Free", "MCP", "API"), pro], [block("Free", "API"), pro]],
    ["one of two equal lines", [block("Compare", "Pro", "Team", "$20", "SSO", "SSO")], [block("Compare", "Pro", "Team", "$20", "SSO")]],
    ["a price in a heading", [block("Team for $40", "SSO")], [block("Team for $45", "SSO")]],
    ["another way to charge", farFromPlans(block("Questions", "Extra credits are billed monthly.")), farFromPlans(block("Questions", "Extra credits are prepaid in packs."))],
  ])("%s", async (_name, before, after) => {
    expect(summarizeChange(before, after).isImportant).toBe(true);
    expect(summarizeChange(after, before).isImportant).toBe(true);
    // Without another fingerprint nobody would ever compare the two.
    expect((await fingerprint(before)).contentHash).not.toBe((await fingerprint(after)).contentHash);
  });
});

describe("summarizeChange: changes that don't matter", () => {
  it.each<Case>([
    ["a new button in a banner with an offer", [block("", "First month for $1", "Log in"), pro], [block("", "First month for $1", "Log in", "Contact salesSign up"), pro]],
    ["other news in that banner", [block("", "First month for $1", "Introducing v4"), pro], [block("", "First month for $1", "Introducing v5 voices"), pro]],
    ["quotes in another order", farFromPlans(block("Stories", "“a”", "50-100", "“b”", "10-25", "750+ reviews")), farFromPlans(block("Stories", "“b”", "10-25", "“a”", "50-100", "750+ reviews"))],
    ["another quote", farFromPlans(block("Customers", "“Great tool for our team”")), farFromPlans(block("Customers", "“We love it every day”"))],
    ["a counter", [block("AI agent", "From $99", "2.1m+ tickets resolved")], [block("AI agent", "From $99", "2.2m+ tickets resolved")]],
    ["a counter in two lines", [block("AI agent", "From $99", "2.1m+", "tickets resolved")], [block("AI agent", "From $99", "2.2m+", "tickets resolved")]],
    ["the number of places left", [block("Managed", "$5,000", "10 of 30 spots left")], [block("Managed", "$5,000", "9 of 30 spots left")]],
    ["a rating", [block("Pro", "$20", "4.8/5 on G2")], [block("Pro", "$20", "4.9/5 on G2")]],
    ["the days until an offer ends", [block("Pro", "$20", "50% off, ends in 3 days")], [block("Pro", "$20", "50% off, ends in 2 days")]],
    ["a quote with numbers", farFromPlans(block("Customers", "“We grew from 50 to 100 people for free”")), farFromPlans(block("Customers", "“We grew from 50 to 200 people for free”"))],
    ["another button in a plan", [block("Pro", "$20", "Buy now")], [block("Pro", "$20", "Upgrade")]],
    ["a button in a plan", [pro], [block("Pro", "$20", "SSO", "API", "Get started")]],
    ["the spaces around a slash", [block("Pro", "$4.99 / month")], [block("Pro", "$4.99/ month")]],
    ["another way to write per month", [block("Pro", "$99per month", "5 seats / month", "3 GB per mo")], [block("Pro", "$99/mo", "5 seats per month", "3 GB/month")]],
    ["capital letters", [block("Pro", "$20", "Audit Log")], [block("Pro", "$20", "AUDIT LOG")]],
    ["a plan name in capital letters", [pro, team], [{ ...pro, heading: "PRO" }, team]],
  ])("%s", (_name, before, after) => {
    const nothing = { isImportant: false, sections: [], reordered: [] };
    expect(summarizeChange(before, after)).toEqual(nothing);
    expect(summarizeChange(after, before)).toEqual(nothing);
  });
});

describe("summarizeChange: what changed", () => {
  it("names the plan and leaves out buttons and equal lines", () => {
    const after = [block("Pro", "$25", "SSO", "API", "Get started"), team];
    expect(summarizeChange([pro, team], after).sections).toEqual([{ heading: "Pro", removed: ["$20"], added: ["$25"] }]);
  });

  it("shows a bare number with the line before it", () => {
    const [before, after] = ["3", "5"].map((limit) => farFromPlans(block("Usage", "Projects", limit)));
    expect(summarizeChange(before!, after!).sections).toEqual([{ heading: "Usage", removed: ["Projects 3"], added: ["Projects 5"] }]);
  });

  it("shows the old and the new name of a plan", () => {
    const { sections } = summarizeChange([pro, team], [{ ...pro, heading: "Growth" }, team]);
    expect(sections).toEqual([{ heading: "Growth", removed: ["Pro"], added: ["Growth"] }]);
  });

  it("finds a plan again when its name has other capital letters", () => {
    const { sections } = summarizeChange([pro, team], [{ ...pro, heading: "PRO", text: "$25\nSSO\nAPI" }, team]);
    expect(sections).toEqual([{ heading: "PRO", removed: ["$20"], added: ["$25"] }]);
  });

  it("finds only the new feature when a plan name has other capital letters", () => {
    const features = ["SSO", "API", "SCIM"].map((name) => block(name, ""));
    const { sections } = summarizeChange([block("Pro", "$20"), ...features], [block("PRO", "$20"), block("MCP", ""), ...features]);
    expect(sections).toEqual([{ heading: "PRO", removed: [], added: ["MCP"] }]);
  });

  it("does not name a value after the row before a price with its own name", () => {
    const table = (seats: string) => [block("Compare", "Projects", "3", "Extra seats at $5", seats, "✓")];
    expect(summarizeChange(table("10"), table("20")).sections).toEqual([{ heading: "Compare", removed: ["10"], added: ["20"] }]);
  });

  it("lists every line of a new plan, after the plans before it", () => {
    const { sections } = summarizeChange([pro, team], [{ ...pro, text: "$25" }, team, enterprise]);
    expect(sections.map(({ heading }) => heading)).toEqual(["Pro", "Enterprise"]);
    expect(sections[1]!.added).toEqual(["Enterprise", "Custom", "SSO", "Priority support"]);
  });

  it("shows a feature that is a heading under its plan", () => {
    const before = [pro, block("Webhooks", ""), block("Backups", "")];
    expect(summarizeChange(before, [pro, block("Backups", "")]).sections).toEqual([{ heading: "Pro", removed: ["Webhooks"], added: [] }]);
  });

  it("shows a value with the name of its row, not with the value before it", () => {
    const table = (mark: string) => [block("Compare", "SAML", mark, "✓", "SCIM", "—", "✓")];
    expect(summarizeChange(table("—"), table("✓")).sections).toEqual([{ heading: "Compare", removed: ["SAML —"], added: ["SAML ✓"] }]);
  });

  it("never names a value after a price", () => {
    const table = (price: string) => [block("Compare", "Credits", `${price}/mo, billed yearly`, "2.5K", "10K")];
    expect(summarizeChange(table("$20"), table("$25")).sections).toEqual([
      { heading: "Compare", removed: ["$20/mo, billed yearly"], added: ["$25/mo, billed yearly"] },
    ]);
  });

  it("shows a price without a plan name that could be the wrong one", () => {
    const table = (price: string) => [block("Compare", "Pro", "Team", price, "$40")];
    expect(summarizeChange(table("$20"), table("$25")).sections[0]).toMatchObject({ removed: ["$20"], added: ["$25"] });
  });

  it("shows swapped prices next to another change", () => {
    const after = [block("Compare", "Pro", "Team", "$40", "$20", "SCIM")];
    expect(summarizeChange([block("Compare", "Pro", "Team", "$20", "$40")], after)).toEqual({
      isImportant: true,
      sections: [{ heading: "Compare", removed: [], added: ["SCIM"] }],
      reordered: ["Compare"],
    });
  });

  it("names a feature that moved to another plan", () => {
    const sso = block("SSO", "Log in with Okta.");
    expect(summarizeChange([pro, sso, team, enterprise], [pro, team, sso, enterprise])).toEqual({ isImportant: true, sections: [], reordered: ["Team", "SSO"] });
  });

  it("names the price table when only the order changed", () => {
    const table = (...prices: string[]) => [block("Compare", "Pro", "Team", ...prices)];
    expect(summarizeChange(table("$20", "$40"), table("$40", "$20"))).toEqual({ isImportant: true, sections: [], reordered: ["Compare"] });
  });
});

describe("changedSections", () => {
  it("has every changed line, also the unimportant ones", () => {
    const [before, after] = [farFromPlans(block("Customers", "“Great tool”")), farFromPlans(block("Customers", "“We love it”"))];
    expect(summarizeChange(before, after).sections).toEqual([]);
    expect(changedSections(before, after)).toEqual([{ heading: "Customers", removed: ["“Great tool”"], added: ["“We love it”"] }]);
    expect(changedSections(before, before)).toEqual([]);
  });
});

describe("describeChange", () => {
  it("adds the prices that changed for sure to the summary", () => {
    const [before, after] = [[block("Pro", "$20/mo")], [block("Pro", "$25/mo")]];
    expect(describeChange(before, after)).toMatchObject({ ...summarizeChange(before, after), claims: [{ kind: "price", before: { value: 20 }, after: { value: 25 } }] });
  });
});

describe("summarizeChange: moved line breaks", () => {
  it("finds nothing when a price and its period are split into two lines", () => {
    const before = [block("Team", "$159per workspace / year", "SSO")];
    const after = [block("Team", "$159", "per workspace / year", "SSO")];
    expect(summarizeChange(before, after)).toEqual({ isImportant: false, sections: [], reordered: [] });
    expect(summarizeChange(after, before)).toEqual({ isImportant: false, sections: [], reordered: [] });
  });

  it("finds nothing when a badge moves behind the price at the same time", () => {
    const before = [block("Pro", "Popular", "$59per workspace / year", "SSO")];
    const after = [block("Pro", "$59Popular", "per workspace / year", "SSO")];
    expect(summarizeChange(before, after).isImportant).toBe(false);
    expect(summarizeChange(after, before).isImportant).toBe(false);
  });

  it("shows only the badge when a plan gets one", () => {
    const before = [block("Pro", "$59per workspace / year")];
    const after = [block("Pro", "$59Popular", "per workspace / year")];
    expect(summarizeChange(before, after).sections).toEqual([{ heading: "Pro", removed: [], added: ["Popular"] }]);
  });

  it.each([
    ["another price", ["$59per workspace / year"], ["$69", "per workspace / year"]],
    ["another period", ["$59per workspace / year"], ["$59", "per workspace / month"]],
    ["two swapped prices", ["$20 monthly", "$30 yearly"], ["$30", "monthly", "$20", "yearly"]],
    ["a number cut in two", ["$590"], ["$5", "90"]],
    ["parts that are not next to each other", ["$59per seat"], ["$59", "SSO", "per seat"]],
  ])("still reports %s", (_name, before, after) => {
    expect(summarizeChange([block("Pro", ...before)], [block("Pro", ...after)]).isImportant).toBe(true);
  });
});

describe("summarizeChange: any page", () => {
  // The same numbers on every run, so a failure can be repeated.
  const random = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  const words = ["API", "SSO", "Projects", "3", "$", "14", "Pro", "Unlimited seats", "Contact sales", "We love it", "2.1m+ reviews", "per month"];
  const page = (next: () => number): Block[] => {
    const pick = () => words[Math.floor(next() * words.length)]!;
    return Array.from({ length: 1 + Math.floor(next() * 8) }, () =>
      block(next() < 0.2 ? "" : pick(), ...Array.from({ length: Math.floor(next() * 5) }, pick)),
    );
  };

  it("finds nothing in two equal pages", () => {
    const next = random(1);
    for (let i = 0; i < 300; i++) {
      const same = page(next);
      expect(summarizeChange(same, structuredClone(same))).toEqual({ isImportant: false, sections: [], reordered: [] });
    }
  });

  it("gives the same answer in both directions", () => {
    const next = random(2);
    for (let i = 0; i < 300; i++) {
      const [one, two] = [page(next), page(next)];
      expect(summarizeChange(one, two).isImportant).toBe(summarizeChange(two, one).isImportant);
    }
  });

  it("always reports a changed price", () => {
    const next = random(3);
    for (let i = 0; i < 300; i++) {
      const rest = page(next);
      const place = Math.floor(next() * (rest.length + 1));
      const withPrice = (price: string) => [...rest.slice(0, place), block("Extra", "Text", price), ...rest.slice(place)];
      expect(summarizeChange(withPrice("$31"), withPrice("$32")).isImportant).toBe(true);
    }
  });

  it("reads the blocks of a cleaned page", () => {
    const html = (price: number) => `<h2>Pro</h2><p>$${price}</p><ul><li>SSO</li></ul><h2>Stories</h2><p>Great</p>`;
    expect(summarizeChange(canonicalize(html(20)), canonicalize(html(25))).sections).toEqual([{ heading: "Pro", removed: ["$20"], added: ["$25"] }]);
  });

  it.each([
    ["digits", [block("Pro", "$1", "1".repeat(2_000_000))]],
    ["spaces", [block("Pro", "$1", `a${" ".repeat(2_000_000)}b`)]],
    ["short lines", [block("Pro", Array.from({ length: 300_000 }, (_, i) => `$${i}`).join("\n"))]],
    ["blocks", Array.from({ length: 100_000 }, (_, i) => block(`Plan ${i}`, `$${i}`))],
    ["blocks with the same heading", Array.from({ length: 100_000 }, (_, i) => block("Plan", `$${i}`))],
  ])("stays fast with very many %s", (_name, before) => {
    const after = before.map(({ heading, text }) => ({ heading, text: `${text}\n+1` }));
    const start = performance.now();
    summarizeChange(before, after);
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});
