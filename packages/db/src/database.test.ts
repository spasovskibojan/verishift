import { expect, it } from "vitest";
import { connect } from "./database.ts";

it("never shows a wrong database URL, because it contains the password", () => {
  expect(() => connect("postgres//user:secret@host/db")).toThrow(/^DATABASE_URL is not a valid URL$/);
});
