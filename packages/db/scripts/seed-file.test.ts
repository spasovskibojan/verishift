import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseSources } from "../src/seed/sources.ts";

it("seed/sources.csv is valid", () => {
  const file = readFileSync(new URL("../../../seed/sources.csv", import.meta.url), "utf8");
  expect(parseSources(file).length).toBeGreaterThan(0);
});
