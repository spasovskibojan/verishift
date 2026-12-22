import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv.ts";

describe("parseCsv", () => {
  it("reads commas, quotes and line breaks inside quoted fields", () => {
    expect(parseCsv('a,"b, c","say ""hi""","two\nlines"\n')).toEqual([["a", "b, c", 'say "hi"', "two\nlines"]]);
  });

  it("handles Windows line endings, a BOM, blank lines and a missing last newline", () => {
    expect(parseCsv("\uFEFFa,b\r\n\r\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("keeps empty fields", () => {
    expect(parseCsv('a,,""\n')).toEqual([["a", "", ""]]);
  });

  it("rejects an unclosed quote", () => {
    expect(() => parseCsv('a,"b\nc,d\n')).toThrow("quoted");
  });
});
