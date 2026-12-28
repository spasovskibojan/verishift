import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const FOLDERS = ["app", "components", "lib"];

// Text from other sites must always be escaped by React.
it("never puts raw HTML into a page", () => {
  const files = FOLDERS.flatMap((folder) =>
    readdirSync(join(import.meta.dirname, folder), { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => join(import.meta.dirname, folder, file)),
  );
  expect(files.length).toBeGreaterThan(0);
  expect(files.filter((file) => /dangerouslySetInnerHTML|innerHTML|srcDoc/.test(readFileSync(file, "utf8")))).toEqual([]);
});
