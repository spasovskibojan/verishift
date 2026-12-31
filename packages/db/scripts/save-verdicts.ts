// Saves the verdicts about the old changes. A verdict counts only while the change shows the same lines.
// Run: node scripts/save-verdicts.ts --from <file>   reads the answers into data/archive/verdicts.json, then saves them in dev
//      node scripts/save-verdicts.ts [--prod]        saves data/archive/verdicts.json again, for example after an import
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { and, eq, isNotNull } from "drizzle-orm";
import { connect } from "../src/database.ts";
import { hashOfDetails, mergeVerdicts, parseVerdicts, type SavedVerdict } from "../src/history/verdicts.ts";
import { changes, companies, sources } from "../src/schema.ts";
import { databaseUrl } from "./env-file.ts";

const VERDICTS = new URL("../../../data/archive/verdicts.json", import.meta.url);

const { values: options } = parseArgs({ options: { prod: { type: "boolean", default: false }, from: { type: "string" } } });
if (options.prod && options.from) throw new Error("The answers belong to the changes in dev. Read them without --prod first.");
const target = options.prod ? "prod" : "dev";

const db = connect(databaseUrl(target));
const rows = await db
  .select({ id: changes.id, company: companies.slug, occurredAt: changes.occurredAt, details: changes.details, isImportant: changes.isImportant, sentence: changes.sentence, highlights: changes.highlights, isMinor: changes.isMinor })
  .from(changes)
  .innerJoin(sources, eq(sources.id, changes.sourceId))
  .innerJoin(companies, eq(companies.id, sources.companyId))
  .where(and(eq(changes.state, "historical"), isNotNull(changes.occurredAt)));
const changeOf = new Map(rows.map((row) => [`${row.company} ${row.occurredAt!.toISOString()}`, row]));

let verdicts: SavedVerdict[] = existsSync(VERDICTS) ? JSON.parse(readFileSync(VERDICTS, "utf8")) : [];
if (options.from) {
  const answers = parseVerdicts(readFileSync(options.from, "utf8")).map((verdict) => {
    const change = changeOf.get(`${verdict.company} ${verdict.occurredAt}`);
    if (!change) throw new Error(`No old change of ${verdict.company} at ${verdict.occurredAt}`);
    return { ...verdict, detailsHash: hashOfDetails(change.details) };
  });
  verdicts = mergeVerdicts(verdicts, answers);
  writeFileSync(VERDICTS, `${JSON.stringify(verdicts, null, 2)}\n`);
}

const outdated: string[] = [];
let saved = 0;
for (const { company, occurredAt, isImportant, sentence = null, highlights = [], isMinor = false, detailsHash } of verdicts) {
  const change = changeOf.get(`${company} ${occurredAt}`);
  if (!change || hashOfDetails(change.details) !== detailsHash) {
    outdated.push(`${company} ${occurredAt}`);
    continue;
  }
  const isSame = change.isImportant === isImportant && change.sentence === sentence && change.isMinor === isMinor;
  if (isSame && hashOfDetails(change.highlights) === hashOfDetails(highlights)) continue;
  await db.update(changes).set({ isImportant, sentence, highlights, isMinor }).where(and(eq(changes.id, change.id), eq(changes.state, "historical")));
  saved++;
}
console.log({ target, verdicts: verdicts.length, saved, public: verdicts.filter(({ isImportant }) => isImportant).length });
if (outdated.length > 0) console.log("These changes show other lines now and need a new verdict:", outdated);
