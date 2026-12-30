// Imports the old copies in data/archive. A rerun writes only what is different. No imported change is public
// before it has a verdict (save-verdicts.ts).
// Run: node scripts/import-history.ts [--prod] [slug …]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";
import { eq } from "drizzle-orm";
import { connect } from "../src/database.ts";
import { saveHistory } from "../src/history/save.ts";
import { type PageCopy, toChanges, toVersions } from "../src/history/timeline.ts";
import { sources } from "../src/schema.ts";
import { parseSources, type SeedSource } from "../src/seed/sources.ts";
import { databaseUrl } from "./env-file.ts";

const ROOT = new URL("../../../", import.meta.url);
// Throws on any other encoding, because a broken currency sign would look like a price that is gone.
const UTF8 = new TextDecoder("utf-8", { fatal: true });
const COPY_NAME = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\.html\.gz$/;

const { values: options, positionals: slugs } = parseArgs({
  allowPositionals: true,
  options: { prod: { type: "boolean", default: false } },
});
const target = options.prod ? "prod" : "dev";

const seed = parseSources(readFileSync(new URL("seed/sources.csv", ROOT), "utf8"));
const unknown = slugs.filter((slug) => !seed.some(({ company }) => company.slug === slug));
if (unknown.length > 0) throw new Error(`Unknown company: ${unknown.join(", ")}`);
const chosen = slugs.length > 0 ? seed.filter(({ company }) => slugs.includes(company.slug)) : seed;

const db = connect(databaseUrl(target));
const report = [];
for (const source of chosen) report.push(await importHistory(source));
console.table(report);
console.log(`Imported into ${target}. "saved" and "removed" count only the rows that are different now.`);

async function importHistory({ company, normalizedUrl }: SeedSource) {
  const [source] = await db.select({ id: sources.id }).from(sources).where(eq(sources.normalizedUrl, normalizedUrl));
  if (!source) throw new Error(`${company.slug} is not in ${target}`);

  const copies = readCopies(company.slug);
  const versions = await toVersions(copies);
  // Saving nothing would delete the history that is already there, for example when the archive folder is missing.
  if (versions.length === 0) throw new Error(`No usable copy of ${company.slug} in data/archive`);
  const changes = toChanges(versions);
  const saved = await saveHistory(db, source.id, { versions, changes });
  return {
    company: company.slug,
    copies: copies.length,
    versions: versions.length,
    changes: changes.length,
    savedVersions: saved.versions,
    savedChanges: saved.changes,
    removedChanges: saved.removed,
  };
}

function readCopies(slug: string): PageCopy[] {
  const folder = new URL(`data/archive/${slug}/`, ROOT);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .sort()
    .flatMap((name) => {
      const time = COPY_NAME.exec(name);
      if (!time) return [];
      const [, year, month, day, hour, minute, second] = time;
      const takenAt = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
      return [{ takenAt, html: UTF8.decode(gunzipSync(readFileSync(new URL(name, folder)))) }];
    });
}
