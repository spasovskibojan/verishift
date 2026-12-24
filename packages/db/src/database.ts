import { neon } from "@neondatabase/serverless";
import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";

export type HttpDatabase = NeonHttpDatabase<Record<string, never>>;

export function connect(databaseUrl: string): HttpDatabase {
  return drizzle(neon(databaseUrl));
}
