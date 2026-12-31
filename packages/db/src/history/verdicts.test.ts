import { describe, expect, it } from "vitest";
import { hashOfDetails, mergeVerdicts, parseVerdicts } from "./verdicts.ts";

const AT = "2026-08-09T01:05:41.000Z";
const entry = (company: string, answer: string) => `### 1. ${company}\n<!-- ${company} ${AT} -->\n**A price changed.**\n\nVerdict:${answer}\n`;

describe("parseVerdicts", () => {
  it("reads yes and no, and skips an empty answer", () => {
    expect(parseVerdicts([entry("acme", " yes"), entry("beta", " "), entry("gamma", "No  ")].join("\n"))).toEqual([
      { company: "acme", occurredAt: AT, isImportant: true },
      { company: "gamma", occurredAt: AT, isImportant: false },
    ]);
  });
  it("reads a file with Windows line ends", () => {
    expect(parseVerdicts(entry("acme", " yes").replaceAll("\n", "\r\n"))).toHaveLength(1);
  });
  it("reads the sentence and the mark of a small change", () => {
    expect(parseVerdicts(`${entry("acme", " yes")}Sentence: Pro costs $25.\nSmall change: yes\n${entry("beta", " yes")}`)).toEqual([
      { company: "acme", occurredAt: AT, isImportant: true, sentence: "Pro costs $25.", isMinor: true },
      { company: "beta", occurredAt: AT, isImportant: true },
    ]);
  });
  it("reads the list under a sentence and stops at an unknown label", () => {
    const [verdict] = parseVerdicts(`${entry("acme", " yes")}Sentence: Pro costs $25.\n- Feature: SSO is new.\n- Model: Two: new names.`);
    expect(verdict!.highlights).toEqual([{ type: "feature", text: "SSO is new." }, { type: "model", text: "Two: new names." }]);
    expect(() => parseVerdicts(`${entry("acme", " yes")}- Rumour: SSO is new.`)).toThrow('"Rumour" is not a type of change');
  });
  it("ignores a list that stands above the verdict", () => {
    expect(parseVerdicts(`<!-- acme ${AT} -->\n- Feature: SSO\nVerdict: yes`)).toEqual([{ company: "acme", occurredAt: AT, isImportant: true }]);
  });
  it("never gives a sentence to another change", () => {
    expect(() => parseVerdicts(`${entry("acme", " yes")}\n### 2. Beta\nSentence: Pro costs $25.`)).toThrow("No verdict stands above");
    expect(() => parseVerdicts(`${entry("acme", " ")}Sentence: Pro costs $25.`)).toThrow("No verdict stands above");
  });
  it("stops at an answer that is not yes or no", () => {
    expect(() => parseVerdicts(entry("acme", " maybe"))).toThrow('"maybe" is not yes or no');
  });
  it("never gives an answer to the change before it", () => {
    expect(() => parseVerdicts(`${entry("acme", " yes")}\n### 2. Beta\nVerdict: yes`)).toThrow("No change belongs to");
  });
});

describe("hashOfDetails", () => {
  it("ignores the order of the keys, but not of the lines", () => {
    const hash = hashOfDetails({ sections: [{ heading: "Pro", added: ["$20", "$25"] }], reordered: [] });
    expect(hashOfDetails({ reordered: [], sections: [{ added: ["$20", "$25"], heading: "Pro" }] })).toBe(hash);
    expect(hashOfDetails({ reordered: [], sections: [{ added: ["$25", "$20"], heading: "Pro" }] })).not.toBe(hash);
  });
});

describe("mergeVerdicts", () => {
  it("keeps the newest verdict of each change", () => {
    const verdict = (company: string, isImportant: boolean) => ({ company, occurredAt: AT, isImportant, detailsHash: "a" });
    expect(mergeVerdicts([verdict("beta", true), verdict("acme", true)], [verdict("beta", false)])).toEqual([verdict("acme", true), verdict("beta", false)]);
  });
});
