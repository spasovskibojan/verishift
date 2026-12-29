import { expect, it } from "vitest";
import { withoutControlCharacters } from "./visible-text.ts";

it("removes characters that hide or reverse text, and keeps lines and other alphabets", () => {
  expect(withoutControlCharacters("Pro \u202e$20\u2066\u200b\u0000\n20 € · Цена")).toBe("Pro $20\n20 € · Цена");
});
