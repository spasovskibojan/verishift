import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";
import { databaseUrl, type Target } from "./env-file.ts";

// Gives a role of 0004_add_roles.sql a new password and writes its URL into a gitignored file. The old password stops
// working at once. Usage: pnpm db:login <role> [--prod]
const LOCAL_FILES: Record<string, string> = {
  pipeline_writer: "../../../apps/worker/.dev.vars",
  web_reader: "../../../apps/web/.env.local",
};
// Never into a file that the local Worker or website reads.
const PROD_FILE = (role: string) => `../.env.prod.${role}.local`;

const [role = "", flag] = process.argv.slice(2);
const target: Target = flag === "--prod" ? "prod" : "dev";
const localFile = LOCAL_FILES[role];
if (!localFile || (flag !== undefined && flag !== "--prod")) {
  throw new Error(`Usage: pnpm db:login <${Object.keys(LOCAL_FILES).join(" | ")}> [--prod]`);
}

const owner = databaseUrl(target);
// Only letters, digits, "-" and "_", so it needs no escaping in SQL or in a URL.
const password = randomBytes(32).toString("base64url");
await neon(owner).query(`ALTER ROLE ${role} LOGIN PASSWORD '${password}'`);

const url = new URL(owner);
url.username = role;
url.password = password;
const file = target === "prod" ? PROD_FILE(role) : localFile;
saveVariable(new URL(file, import.meta.url), "DATABASE_URL", url.href);
console.log(`${role} can log in to ${target}. Its URL is in ${file.replace("../../../", "").replace("../", "packages/db/")}`);

function saveVariable(path: URL, name: string, value: string): void {
  const lines = existsSync(path) ? readFileSync(path, "utf8").trimEnd().split(/\r?\n/) : [];
  const line = `${name}=${value}`;
  const index = lines.findIndex((other) => other.startsWith(`${name}=`));
  if (index === -1) lines.push(line);
  else lines[index] = line;
  writeFileSync(path, `${lines.join("\n")}\n`);
}
