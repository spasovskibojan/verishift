import { createHash } from "node:crypto";
import { CHANGE_TYPES, type Highlight } from "../schema.ts";

// Whether an old change is worth showing.
export interface Verdict {
  company: string;
  occurredAt: string;
  isImportant: boolean;
  // Missing in verdicts that were saved before there were sentences.
  sentence?: string;
  highlights?: Highlight[];
  isMinor?: boolean;
}

// The hash of the details that were judged. A verdict counts only for these.
export interface SavedVerdict extends Verdict {
  detailsHash: string;
}

const HEADING = /^#{1,6} /;
const CHANGE = /^<!-- (?<company>[a-z0-9-]+) (?<occurredAt>\d{4}-\d\d-\d\dT[\d:.]+Z) -->$/;
const ANSWER = /^Verdict:(?<answer>.*)$/;
const SENTENCE = /^Sentence:(?<sentence>.*)$/;
const HIGHLIGHT = /^- (?<label>\p{L}+): (?<text>.+)$/u;
const SMALL_CHANGE = /^Small change: yes$/i;

// Reads the file with the answers. An empty answer is no verdict, and an unknown one stops everything. A sentence,
// its list ("- Feature: ...") and "Small change: yes" stand under the verdict they belong to.
export function parseVerdicts(markdown: string): Verdict[] {
  const verdicts: Verdict[] = [];
  let change: { company: string; occurredAt: string } | null = null;
  let verdict: Verdict | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    if (HEADING.test(line)) change = verdict = null;
    const { company, occurredAt } = CHANGE.exec(line)?.groups ?? {};
    if (company && occurredAt) {
      change = { company, occurredAt };
      verdict = null;
    }

    const sentence = SENTENCE.exec(line)?.groups?.sentence?.trim();
    const isMinor = SMALL_CHANGE.test(line);
    if (sentence || isMinor) {
      if (!verdict) throw new Error(`No verdict stands above "${line}"`);
      if (sentence) verdict.sentence = sentence;
      if (isMinor) verdict.isMinor = true;
      continue;
    }

    const highlight = verdict && HIGHLIGHT.exec(line)?.groups;
    if (verdict && highlight) {
      (verdict.highlights ??= []).push({ type: changeTypeOf(highlight.label!), text: highlight.text!.trim() });
      continue;
    }

    const answer = ANSWER.exec(line)?.groups?.answer?.trim().toLowerCase();
    if (!answer) continue;
    if (!change) throw new Error(`No change belongs to "${line}"`);
    if (answer !== "yes" && answer !== "no") throw new Error(`${change.company} ${change.occurredAt}: "${answer}" is not yes or no`);
    verdict = { ...change, isImportant: answer === "yes" };
    verdicts.push(verdict);
  }
  return verdicts;
}

function changeTypeOf(label: string): Highlight["type"] {
  const type = CHANGE_TYPES.find((name) => name === label.toLowerCase());
  if (!type) throw new Error(`"${label}" is not a type of change`);
  return type;
}

// The same for the same details: jsonb does not keep the order of the keys.
export function hashOfDetails(details: unknown): string {
  return createHash("sha256").update(JSON.stringify(details, withSortedKeys)).digest("hex");
}

function withSortedKeys(_key: string, value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([one], [two]) => (one < two ? -1 : 1)));
}

// New verdicts replace the old ones about the same change.
export function mergeVerdicts(saved: readonly SavedVerdict[], next: readonly SavedVerdict[]): SavedVerdict[] {
  const keyOf = ({ company, occurredAt }: Verdict) => `${company} ${occurredAt}`;
  const merged = new Map([...saved, ...next].map((verdict) => [keyOf(verdict), verdict]));
  return [...merged].sort(([one], [two]) => (one < two ? -1 : 1)).map(([, verdict]) => verdict);
}
