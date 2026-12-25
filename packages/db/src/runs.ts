import { and, eq, lt, sql } from "drizzle-orm";
import type { HttpDatabase } from "./database.ts";
import { runs } from "./schema.ts";

export interface RunSummary {
  claimed: number;
  fetched: number;
  changed: number;
  confirmed: number;
  noise: number;
  failed: number;
  subrequests: number;
  error: string | null;
}

// Also closes runs that never finished, for example because Cloudflare stopped them.
export async function startRun(db: HttpDatabase): Promise<number> {
  const [, [run]] = await db.batch([
    db
      .update(runs)
      .set({ status: "failed", finishedAt: sql`now()`, error: "Did not finish within 15 minutes" })
      .where(and(eq(runs.status, "running"), lt(runs.startedAt, sql`now() - interval '15 minutes'`))),
    db.insert(runs).values({}).returning({ id: runs.id }),
  ]);
  return run!.id;
}

export async function finishRun(
  db: HttpDatabase,
  id: number,
  status: "succeeded" | "failed",
  summary: RunSummary,
): Promise<void> {
  await db
    .update(runs)
    .set({ ...summary, status, finishedAt: sql`now()` })
    .where(eq(runs.id, id));
}
