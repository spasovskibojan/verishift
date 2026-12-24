import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { insertSources } from "../src/seed/insert.ts";
import { parseSources } from "../src/seed/sources.ts";
import { databaseUrl } from "./env-file.ts";

const SEED_FILE = new URL("../../../seed/sources.csv", import.meta.url);

const { values: options } = parseArgs({
  options: { prod: { type: "boolean", default: false }, "dry-run": { type: "boolean", default: false } },
});

const target = options.prod ? "prod" : "dev";

const seed = parseSources(readFileSync(SEED_FILE, "utf8"));
console.log(`${seed.length} sources in the file are valid.`);

if (options["dry-run"]) {
  console.log("Dry run: nothing was written.");
} else {
  const added = await insertSources(drizzle(neon(databaseUrl(target))), seed);
  console.log(`Added to ${target}: ${added.companies} companies, ${added.sources} sources.`);
}
