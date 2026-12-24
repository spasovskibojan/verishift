import { describe, expect, it } from "vitest";
import { compareBlocks, fingerprint } from "./blocks.ts";
import { canonicalize } from "./canonicalize.ts";

const hash = (html: string) => fingerprint(canonicalize(html));

const page = ({ price = "$20", extra = "" } = {}) => `
  <h2>Free</h2><p>$0</p><p>10,000 requests/mo</p>
  <h2>Pro</h2><p>${price} per month</p><p>$16<sup>.99</sup> billed yearly</p>
  ${extra}`;

describe("fingerprint", () => {
  it.each([
    ["a cookie banner", "", `<div class="cookie-banner"><p>We use cookies</p></div>`],
    ["a timestamp", "<p>Updated December 22, 2026 at 10:32 AM</p>", "<p>Updated December 23, 2026 at 9:05 AM</p>"],
    ["a customer counter", "<p>Join 12,483 teams</p>", "<p>Join 12,519 teams</p>"],
    [
      "renumbered and reordered footnotes",
      `<h3>More</h3><p>Flash<sup>1</sup> Veo 3.1<a href="#fn-b"><sup>2</sup></a></p><li id="fn-a">1. In 20 countries</li><li id="fn-b">2. Taxes apply</li>`,
      `<h3>More</h3><p>Flash<sup>2</sup> Veo 3.1<a href="#fn-b"><sup>1</sup></a></p><li id="fn-b">1. Taxes apply</li><li id="fn-a">2. In 20 countries</li>`,
    ],
  ])("ignores %s", async (_name, before, after) => {
    expect((await hash(page({ extra: after }))).contentHash).toBe((await hash(page({ extra: before }))).contentHash);
  });

  it("changes exactly one block hash when one price changes", async () => {
    const before = await hash(page());
    const after = await hash(page({ price: "$25" }));

    expect(after.contentHash).not.toBe(before.contentHash);
    expect(compareBlocks(before.blockHashes, after.blockHashes)).toEqual({
      removed: [before.blockHashes[1]],
      added: [after.blockHashes[1]],
    });
  });

  it("notices a changed limit and changed cents", async () => {
    const { contentHash } = await hash(page());
    expect((await hash(page().replace("10,000", "5,000"))).contentHash).not.toBe(contentHash);
    expect((await hash(page().replace(".99", ".49"))).contentHash).not.toBe(contentHash);
  });

  it("ignores the order of the blocks", async () => {
    const [free, pro] = ["<h2>Free</h2><p>$0</p>", "<h2>Pro</h2><p>$20</p>"];
    expect((await hash(free + pro)).contentHash).toBe((await hash(pro + free)).contentHash);
  });

  it("notices when two plans swap their prices", async () => {
    const before = await hash("<h2>Pro</h2><p>$20</p><h2>Team</h2><p>$30</p>");
    const after = await hash("<h2>Pro</h2><p>$30</p><h2>Team</h2><p>$20</p>");
    expect(after.contentHash).not.toBe(before.contentHash);
  });

  it("notices when a feature without text moves to another plan", async () => {
    const [pro, team, sso, api] = ["<h2>Pro</h2><p>$20</p>", "<h2>Team</h2><p>$30</p>", "<h4>SSO</h4>", "<h4>API</h4>"];
    const before = await hash(pro + sso + team + api);
    const after = await hash(pro + team + sso + api);
    expect(after.contentHash).not.toBe(before.contentHash);
  });

  it("notices a shorter trial in a dropdown and a price above a star", async () => {
    const trial = (days: number) => `<nav class="w-dropdown-list"><p>Try it with a ${days}-day free trial.</p></nav>`;
    expect((await hash(page({ extra: trial(7) }))).contentHash).not.toBe((await hash(page({ extra: trial(30) }))).contentHash);
    const popular = (price: string) => page({ extra: `<h2>Team</h2><p>${price}</p><p>★ Most popular</p>` });
    expect((await hash(popular("$59"))).contentHash).not.toBe((await hash(popular("$49"))).contentHash);
  });

  it("notices when an offer is extended", async () => {
    const offer = (end: string) => page({ extra: `<p>50% off until ${end}</p>` });
    expect((await hash(offer("January 31, 2027"))).contentHash).not.toBe((await hash(offer("January 11, 2027"))).contentHash);
  });

  it("notices when one of two identical blocks is removed", async () => {
    const block = "<h2>Pro</h2><p>$20</p>";
    const before = await hash(block + block);
    const after = await hash(block);

    expect(after.contentHash).not.toBe(before.contentHash);
    expect(compareBlocks(before.blockHashes, after.blockHashes)).toEqual({ removed: [before.blockHashes[0]], added: [] });
  });
});
