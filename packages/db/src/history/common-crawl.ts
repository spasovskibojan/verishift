import type { SeedSource } from "../seed/sources.ts";

// A part of a file in the archive.
export interface FilePart {
  file: string;
  offset: number;
  length: number;
}

export interface ArchivedCopy extends FilePart {
  timestamp: string;
  // The same for two copies with the same content.
  digest: string;
}

const TIMESTAMP = /^\d{14}$/;
const HEADERS_END = "\r\n\r\n";

// The index is sorted by this name of a page: "https://www.acme.com/Pricing/" is "com,acme)/pricing".
export function indexKeyOf({ url }: Pick<SeedSource, "url">): string {
  const { hostname, pathname } = new URL(url);
  const host = hostname.replace(/^www\./, "").split(".").reverse().join(",");
  return `${host})${pathname.replace(/\/$/, "").toLowerCase()}`;
}

// `clusterLines` holds the first entry of every index block, so the page starts in the last block that begins before it.
export function findIndexBlocks(clusterLines: readonly string[], key: string): FilePart[] {
  const prefix = `${key} `;
  let low = 0;
  let high = clusterLines.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (clusterLines[middle]! < prefix) low = middle + 1;
    else high = middle;
  }
  let end = low;
  while (clusterLines[end]?.startsWith(prefix)) end++;
  return clusterLines.slice(Math.max(0, low - 1), end).map(parseClusterLine);
}

function parseClusterLine(line: string): FilePart {
  const [, file, offset, length] = line.split("\t");
  if (!file || !offset || !length) throw new Error(`Unknown index line: ${line.slice(0, 200)}`);
  return { file, offset: Number(offset), length: Number(length) };
}

// The whole HTML copies of one page, oldest first. A cut-off copy would look like a page that lost its last plans.
export function usableCopies(indexBlock: string, key: string, before: string): ArchivedCopy[] {
  return indexBlock
    .split("\n")
    .filter((line) => line.startsWith(`${key} `))
    .map((line) => ({ timestamp: line.split(" ")[1]!, entry: JSON.parse(line.slice(line.indexOf("{"))) as IndexEntry }))
    .filter(({ timestamp, entry }) => TIMESTAMP.test(timestamp) && timestamp < before && isWholePage(entry))
    .map(({ timestamp, entry }) => ({
      timestamp,
      digest: entry.digest,
      file: entry.filename,
      offset: Number(entry.offset),
      length: Number(entry.length),
    }))
    .sort((one, two) => one.timestamp.localeCompare(two.timestamp));
}

interface IndexEntry {
  status?: string;
  mime?: string;
  truncated?: string;
  digest: string;
  filename: string;
  offset: string;
  length: string;
}

function isWholePage({ status, mime, truncated }: IndexEntry): boolean {
  return status === "200" && mime === "text/html" && !truncated;
}

// A record is the headers of the archive, the headers of the page, the page and an empty line.
export function pageOfRecord(record: Buffer): Buffer {
  const archiveHeadersEnd = record.indexOf(HEADERS_END);
  const pageHeadersEnd = record.indexOf(HEADERS_END, archiveHeadersEnd + HEADERS_END.length);
  if (archiveHeadersEnd === -1 || pageHeadersEnd === -1) throw new Error("Unknown record format");
  return record.subarray(pageHeadersEnd + HEADERS_END.length, record.length - HEADERS_END.length);
}
