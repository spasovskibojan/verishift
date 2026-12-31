import type { PublicChange } from "@verishift/db";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChangeProof } from "./change-proof.tsx";
import { ChangeTimeline } from "./change-timeline.tsx";

const ATTACKS = ["</script><script>alert(1)</script>", '<img src=x onerror="alert(1)">', '"><a href="javascript:alert(1)">$20</a>'];

const change = (changed: Partial<PublicChange> = {}): PublicChange => ({
  id: 7,
  company: "Acme",
  slug: "acme",
  url: "https://acme.com/pricing",
  date: new Date("2026-12-26T14:30:00Z"),
  isHistorical: false,
  previousSeenAt: new Date("2026-12-26T08:00:00Z"),
  firstSeenAt: new Date("2026-12-26T14:00:00Z"),
  details: { sections: [{ heading: "Pro", removed: ["$20 per user"], added: ["$25 per user"] }], reordered: [] },
  sentence: null,
  highlights: [],
  isMinor: false,
  ...changed,
});
const proofOf = (changed?: Partial<PublicChange>) => renderToStaticMarkup(<ChangeProof change={change(changed)} />);

describe("the sentence of a change", () => {
  const timelineOf = (...changes: PublicChange[]) => renderToStaticMarkup(<ChangeTimeline changes={changes} />);
  const sentence = "Pro costs $25 per user, up from $20.";

  it("stands above the lines on the page of the change and replaces them in a list", () => {
    expect(proofOf({ sentence }).indexOf(sentence)).toBeGreaterThan(-1);
    expect(proofOf({ sentence }).indexOf(sentence)).toBeLessThan(proofOf({ sentence }).indexOf("Removed"));
    expect(timelineOf(change({ sentence }))).toContain(sentence);
    expect(timelineOf(change({ sentence }))).not.toContain("Removed");
  });

  it("is followed by the other changes with their labels", () => {
    const highlights = [{ type: "model" as const, text: "GPT-9 is new." }, { type: "offer" as const, text: ATTACKS[1]! }];
    for (const html of [proofOf({ sentence, highlights }), timelineOf(change({ sentence, highlights }))]) {
      expect(html).toMatch(/Model<.*GPT-9 is new\..*Offer</);
      expect(html).not.toContain("<img");
    }
  });

  it("is escaped", () => {
    for (const isMinor of [false, true]) expect(timelineOf(change({ sentence: ATTACKS[1]!, isMinor }))).not.toContain("<img");
    expect(proofOf({ sentence: ATTACKS[1]! })).not.toContain("<img");
  });

  it("puts a small change after the others of the day, without its lines", () => {
    const html = timelineOf(change({ id: 1, isMinor: true, sentence }), change({ id: 2 }));
    expect(html.indexOf("/changes/2")).toBeLessThan(html.indexOf("/changes/1"));
    expect(html.match(/Removed/g)).toHaveLength(1);
    expect(timelineOf(change({ isMinor: true }))).toContain("Removed");
  });
});

describe("ChangeProof", () => {
  it("shows both versions, the three times and the source", () => {
    const html = proofOf();
    for (const text of ["26 December 2026 at 08:00 UTC", "26 December 2026 at 14:00 UTC", "26 December 2026 at 14:30 UTC", 'href="https://acme.com/pricing"', "Removed", "Added"]) {
      expect(html).toContain(text);
    }
  });

  it("puts two prices side by side only when the change is clear", () => {
    const valueOf = (value: number) => ({ value, unit: "USD", per: "month" as const, billed: null, isPerSeat: true, line: `$${value} per user` });
    const { details } = change();
    const html = proofOf({ details: { ...details, claims: [{ kind: "price", plan: "Pro", before: valueOf(20), after: valueOf(25) }] } });
    expect(html).toContain("Before");
    expect(proofOf()).not.toContain("Before");
  });

  it("claims no exact day and no second check for a change from the archive", () => {
    const html = proofOf({ isHistorical: true, previousSeenAt: new Date("2026-09-07T21:40:28Z"), date: new Date("2026-10-11T05:58:03Z") });
    expect(html).toContain("Between 7 September and 11 October 2026");
    expect(html).toContain("Common Crawl");
    expect(html).not.toMatch(/second check|UTC/);
  });

  it("escapes markup in the text of other sites", () => {
    const details = { sections: ATTACKS.map((attack) => ({ heading: attack, removed: [attack], added: [`${attack} new`] })), reordered: ATTACKS };
    for (const html of [proofOf({ details }), renderToStaticMarkup(<ChangeTimeline changes={[change({ details })]} />)]) {
      expect(html).toContain("&lt;img src=x");
      expect(html).not.toMatch(/<script|<img|href="javascript:/);
    }
  });
});
