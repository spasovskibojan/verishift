import { describe, expect, it } from "vitest";
import { findIndexBlocks, indexKeyOf, pageOfRecord, usableCopies } from "./common-crawl.ts";

const KEY = "com,acme)/pricing";
const BEFORE = "20261224";

describe("indexKeyOf", () => {
  it.each([
    ["https://www.acme.com/pricing/", KEY],
    ["https://docs.acme.com/en/Plans", "com,acme,docs)/en/plans"],
  ])("%s", (url, key) => expect(indexKeyOf({ url })).toBe(key));
});

describe("findIndexBlocks", () => {
  const cluster = (...keys: string[]) => keys.map((key, index) => `${key}\tcdx-0.gz\t${index * 10}\t10\t${index}`);
  const offsets = (lines: string[]) => findIndexBlocks(lines, KEY).map(({ offset }) => offset);

  it("takes the last block that begins before the page", () => {
    expect(offsets(cluster("com,aaa)/ 1", "com,abc)/ 1", "com,zzz)/ 1"))).toEqual([10]);
  });
  it("takes every block that begins with the page too", () => {
    expect(offsets(cluster("com,abc)/ 1", `${KEY} 2026`, `${KEY} 2027`, "com,acme)/pricing/faq 1"))).toEqual([0, 10, 20]);
  });
  it("works at both ends of the index", () => {
    expect(offsets(cluster("com,zzz)/ 1"))).toEqual([]);
    expect(offsets(cluster("com,aaa)/ 1"))).toEqual([0]);
  });
});

describe("usableCopies", () => {
  const entry = (timestamp: string, fields = {}, key = KEY) =>
    `${key} ${timestamp} ${JSON.stringify({ status: "200", mime: "text/html", digest: "A", filename: "x.warc.gz", offset: "5", length: "7", ...fields })}`;
  const timestamps = (...lines: string[]) => usableCopies(lines.join("\n"), KEY, BEFORE).map(({ timestamp }) => timestamp);

  it("sorts the copies and reads where they are", () => {
    expect(timestamps(entry("20260202000000"), entry("20260101000000"))).toEqual(["20260101000000", "20260202000000"]);
    expect(usableCopies(entry("20260101000000"), KEY, BEFORE)[0]).toMatchObject({ file: "x.warc.gz", offset: 5, length: 7 });
  });
  it.each([
    ["errors and redirects", entry("20260101000000", { status: "301" })],
    ["cut-off copies", entry("20260101000000", { truncated: "length" })],
    ["other pages", entry("20260101000000", {}, `${KEY}/faq`)],
    ["copies from the days of our own checks", entry("20261224000000")],
    ["names that are not a time", entry("../../../secret")],
  ])("leaves out %s", (_, line) => expect(timestamps(line)).toEqual([]));
});

describe("pageOfRecord", () => {
  it("returns the page without any headers", () => {
    const record = Buffer.from("WARC/1.0\r\nA: 1\r\n\r\nHTTP/1.1 200\r\nB: 2\r\n\r\n<p>one\r\n\r\ntwo</p>\r\n\r\n");
    expect(pageOfRecord(record).toString()).toBe("<p>one\r\n\r\ntwo</p>");
  });
  it("refuses anything else", () => expect(() => pageOfRecord(Buffer.from("<html>"))).toThrow("Unknown record"));
});
