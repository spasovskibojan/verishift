// Downloads old copies of our pages from Common Crawl into data/archive. A rerun continues where the last one stopped.
// Run: node scripts/download-history.ts CC-MAIN-2026-04 CC-MAIN-2026-08
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { type ArchivedCopy, type FilePart, findIndexBlocks, indexKeyOf, pageOfRecord, usableCopies } from "../src/history/common-crawl.ts";
import { parseSources, type SeedSource } from "../src/seed/sources.ts";

const ROOT = new URL("../../../", import.meta.url);
const ARCHIVE = new URL("data/archive/", ROOT);
const INDEX = new URL("data/archive-index/", ROOT);
const PAUSE_FILE = new URL("paused-until.txt", INDEX);

const HOST = "https://data.commoncrawl.org";
const USER_AGENT = "Mozilla/5.0 (compatible; archive-research-script/0.1)";
const MS_BETWEEN_REQUESTS = 3_500;
const REQUEST_TIMEOUT_MS = 10 * 60_000;
const REFUSED = new Set([403, 429, 503]);
const PAUSE_AFTER_REFUSAL_MS = 24 * 60 * 60_000;
// Our own checks started on this day.
const LIVE_SINCE = "20261224";

const crawls = process.argv.slice(2);
if (crawls.length === 0 || !crawls.every((crawl) => /^CC-MAIN-\d{4}-\d{2}$/.test(crawl))) {
  throw new Error("Usage: node scripts/download-history.ts CC-MAIN-2026-04 …");
}
mkdirSync(INDEX, { recursive: true });
if (existsSync(PAUSE_FILE) && Date.now() < Date.parse(readFileSync(PAUSE_FILE, "utf8"))) {
  throw new Error(`The archive refused us. Try again after ${readFileSync(PAUSE_FILE, "utf8")}`);
}

const sources = parseSources(readFileSync(new URL("seed/sources.csv", ROOT), "utf8"));
let requests = 0;
let failures = 0;

for (const crawl of crawls) {
  await attempt(crawl, async () => {
    const blocks = await cached(`${crawl}.blocks.json`, () => findBlocks(crawl));
    for (const source of sources) await attempt(`${crawl} ${source.company.slug}`, () => downloadCopies(crawl, source, blocks));
  });
}
console.log(`Finished with ${requests} requests and ${failures} failures.${failures > 0 ? " Run it again for the rest." : ""}`);
if (failures > 0) process.exitCode = 1;

async function findBlocks(crawl: string): Promise<Record<string, FilePart[]>> {
  const cluster = await download(`/cc-index/collections/${crawl}/indexes/cluster.idx`);
  const lines = cluster.toString("latin1").trimEnd().split("\n");
  return Object.fromEntries(sources.map((source) => [source.company.slug, findIndexBlocks(lines, indexKeyOf(source))]));
}

async function downloadCopies(crawl: string, source: SeedSource, blocks: Record<string, FilePart[]>): Promise<void> {
  const { slug } = source.company;
  const copies = await cached(`${crawl}.${slug}.json`, async () => {
    const ownBlocks = blocks[slug];
    if (!ownBlocks) throw new Error(`New company: delete data/archive-index/${crawl}.blocks.json first`);
    const found: ArchivedCopy[] = [];
    for (const block of ownBlocks) {
      const text = gunzipSync(await download(`/cc-index/collections/${crawl}/indexes/${block.file}`, block)).toString();
      found.push(...usableCopies(text, indexKeyOf(source), LIVE_SINCE));
    }
    return found;
  });

  mkdirSync(new URL(`${slug}/`, ARCHIVE), { recursive: true });
  const fileOf = ({ timestamp }: ArchivedCopy) => new URL(`${slug}/${timestamp}.html.gz`, ARCHIVE);
  for (const copy of copies) {
    if (existsSync(fileOf(copy))) continue;
    const twin = copies.find((other) => other.digest === copy.digest && existsSync(fileOf(other)));
    const page = twin ? readFileSync(fileOf(twin)) : gzipSync(pageOfRecord(gunzipSync(await download(`/${copy.file}`, copy))));
    writeWhole(fileOf(copy), page);
  }
  console.log(`${crawl} ${slug}: ${copies.map(({ timestamp }) => timestamp.slice(0, 8)).join(" ") || "no copy"}`);
}

async function download(path: string, part?: FilePart): Promise<Buffer> {
  await new Promise((resolve) => setTimeout(resolve, MS_BETWEEN_REQUESTS));
  requests++;
  const response = await fetch(HOST + path, {
    headers: { "User-Agent": USER_AGENT, ...(part && { Range: `bytes=${part.offset}-${part.offset + part.length - 1}` }) },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (REFUSED.has(response.status)) {
    const until = new Date(Date.now() + PAUSE_AFTER_REFUSAL_MS).toISOString();
    writeFileSync(PAUSE_FILE, until);
    console.error(`The archive answered ${response.status}. Stopped until ${until}.`);
    process.exit(1);
  }
  if (response.status !== (part ? 206 : 200)) throw new Error(`${response.status} for ${path}`);
  return Buffer.from(await response.arrayBuffer());
}

async function cached<Value>(name: string, load: () => Promise<Value>): Promise<Value> {
  const file = new URL(name, INDEX);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as Value;
  const value = await load();
  writeWhole(file, JSON.stringify(value));
  return value;
}

// A file that was cut off by a crash would count as finished in every rerun.
function writeWhole(file: URL, content: Buffer | string): void {
  const unfinished = new URL(`${file.href}.tmp`);
  writeFileSync(unfinished, content);
  renameSync(unfinished, file);
}

// One failed answer must not stop the others.
async function attempt(label: string, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    failures++;
    console.error(`${label} failed: ${error instanceof Error ? error.message : error}`);
  }
}
