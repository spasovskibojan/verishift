import { existsSync, readFileSync } from "node:fs";
import { parseArgs, parseEnv } from "node:util";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { insertSources } from "../src/seed/insert.ts";
import { parseSources } from "../src/seed/sources.ts";

const SEED_FILE = new URL("../../../seed/sources.csv", import.meta.url);

const { values: options } = parseArgs({
  options: { prod: { type: "boolean", default: false }, "dry-run": { type: "boolean", default: false } },
});

const target = options.prod ? "prod" : "dev";
const envFile = new URL(options.prod ? "../.env.prod.local" : "../.env.local", import.meta.url);

const seed = parseSources(readFileSync(SEED_FILE, "utf8"));
console.log(`${seed.length} sources in the file are valid.`);

if (options["dry-run"]) {
  console.log("Dry run: nothing was written.");
} else {
  const added = await insertSources(drizzle(neon(databaseUrl())), seed);
  console.log(`Added to ${target}: ${added.companies} companies, ${added.sources} sources.`);
}

// Read from the file only: a DATABASE_URL_UNPOOLED left in the shell must not decide the target.
function databaseUrl(): string {
  const url = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")).DATABASE_URL_UNPOOLED : undefined;
  if (!url) throw new Error(`DATABASE_URL_UNPOOLED for ${target} is missing in packages/db/${envFile.pathname.split("/").at(-1)}`);
  return url;
}
