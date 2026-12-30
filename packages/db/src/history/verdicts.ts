import { createHash } from "node:crypto";

// Whether an old change is worth showing.
export interface Verdict {
  company: string;
  occurredAt: string;
  isImportant: boolean;
}

// The hash of the details that were judged. A verdict counts only for these.
export interface SavedVerdict extends Verdict {
  detailsHash: string;
}

const HEADING = /^#{1,6} /;
const CHANGE = /^<!-- (?<company>[a-z0-9-]+) (?<occurredAt>\d{4}-\d\d-\d\dT[\d:.]+Z) -->$/;
const ANSWER = /^Verdict:(?<answer>.*)$/;

// Reads the file with the answers. An empty answer is no verdict, and an unknown one stops everything.
export function parseVerdicts(markdown: string): Verdict[] {
  const verdicts: Verdict[] = [];
  let change: { company: string; occurredAt: string } | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    if (HEADING.test(line)) change = null;
    const { company, occurredAt } = CHANGE.exec(line)?.groups ?? {};
    if (company && occurredAt) change = { company, occurredAt };

    const answer = ANSWER.exec(line)?.groups?.answer?.trim().toLowerCase();
    if (!answer) continue;
    if (!change) throw new Error(`No change belongs to "${line}"`);
    if (answer !== "yes" && answer !== "no") throw new Error(`${change.company} ${change.occurredAt}: "${answer}" is not yes or no`);
    verdicts.push({ ...change, isImportant: answer === "yes" });
  }
  return verdicts;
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
