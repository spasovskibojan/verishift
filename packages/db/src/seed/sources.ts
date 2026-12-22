import { checkUrl, normalizeUrl } from "@verishift/core";
import { sourceKind } from "../schema.ts";
import { parseCsv } from "./csv.ts";

const COLUMNS = ["company", "website", "kind", "url", "robots_note", "tos_note"] as const;

type Column = (typeof COLUMNS)[number];
type SourceKind = (typeof sourceKind.enumValues)[number];

export interface SeedSource {
  company: { slug: string; name: string; website: string };
  kind: SourceKind;
  url: string;
  normalizedUrl: string;
}

// Throws on the first bad row, so a mistake in the file never reaches the database.
export function parseSources(csv: string): SeedSource[] {
  const [header, ...rows] = parseCsv(csv);
  if (header?.join() !== COLUMNS.join()) throw new Error(`Expected columns: ${COLUMNS.join(", ")}`);

  const seen = new Set<string>();
  return rows.map((row, index) => {
    const source = parseRow(row, `Source ${index + 1}`);
    if (seen.has(source.normalizedUrl)) throw new Error(`Duplicate page: ${source.url}`);
    seen.add(source.normalizedUrl);
    return source;
  });
}

function parseRow(row: string[], label: string): SeedSource {
  if (row.length !== COLUMNS.length) {
    throw new Error(`${label}: expected ${COLUMNS.length} fields, got ${row.length}`);
  }
  const value = (column: Column): string => {
    const text = row[COLUMNS.indexOf(column)]?.trim();
    if (!text) throw new Error(`${label}: "${column}" is empty`);
    return text;
  };
  const safeUrl = (column: Column): URL => {
    const result = checkUrl(value(column));
    if (!result.ok) throw new Error(`${label}: "${column}" is not allowed (${result.reason})`);
    return result.url;
  };

  // The notes stay in the file, but a source without them hasn't been reviewed.
  value("robots_note");
  value("tos_note");

  const name = value("company");
  const url = safeUrl("url");
  return {
    company: { slug: slugify(name), name, website: safeUrl("website").href },
    kind: parseKind(value("kind"), label),
    url: url.href,
    normalizedUrl: normalizeUrl(url),
  };
}

function parseKind(text: string, label: string): SourceKind {
  const kind = sourceKind.enumValues.find((allowed) => allowed === text);
  if (!kind) throw new Error(`${label}: unknown kind "${text}"`);
  return kind;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
