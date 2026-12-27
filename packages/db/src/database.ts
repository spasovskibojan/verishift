import { neon } from "@neondatabase/serverless";
import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";

export type HttpDatabase = NeonHttpDatabase<Record<string, never>>;

export function connect(databaseUrl: string): HttpDatabase {
  // The driver's own error would show the whole URL, with the password.
  if (!URL.canParse(databaseUrl)) throw new Error("DATABASE_URL is not a valid URL");
  return drizzle(neon(databaseUrl));
}
