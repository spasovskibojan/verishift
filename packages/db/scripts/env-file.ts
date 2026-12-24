import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

export type Target = "dev" | "prod";

const ENV_FILES = { dev: ".env.local", prod: ".env.prod.local" };

// Read from the file only: a DATABASE_URL_UNPOOLED left in the shell must not decide the target.
export function databaseUrl(target: Target): string {
  const file = new URL(`../${ENV_FILES[target]}`, import.meta.url);
  const url = existsSync(file) ? parseEnv(readFileSync(file, "utf8")).DATABASE_URL_UNPOOLED : undefined;
  if (!url) throw new Error(`DATABASE_URL_UNPOOLED for ${target} is missing in packages/db/${ENV_FILES[target]}`);
  return url;
}
