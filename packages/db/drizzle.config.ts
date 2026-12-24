import { defineConfig } from "drizzle-kit";
import { databaseUrl } from "./scripts/env-file.ts";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./migrations",
  dbCredentials: { url: databaseUrl("dev") },
  strict: true,
  verbose: true,
});
