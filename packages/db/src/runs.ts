import { and, eq, lt, sql } from "drizzle-orm";
import type { HttpDatabase } from "./database.ts";
import { runs } from "./schema.ts";

export type RunResult = "succeeded" | "failed";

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

// One message a day about failed runs is enough. Inside a transaction now() stays the same, so this finds exactly
// the runs that the transaction has just closed.
const alertAboutFailedRun = sql`
  INSERT INTO alerts (kind, dedupe_key, detail)
  SELECT 'run_failed', 'run_failed:' || to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD'), concat_ws(': ', id::text, error)
  FROM runs
  WHERE status = 'failed' AND finished_at = now()
  ORDER BY id
  LIMIT 1
  ON CONFLICT (dedupe_key) DO NOTHING
`;

// Also closes runs that never finished, for example because Cloudflare stopped them.
export async function startRun(db: HttpDatabase): Promise<number> {
  const [, , [run]] = await db.batch([
    db
      .update(runs)
      .set({ status: "failed", finishedAt: sql`now()`, error: "Did not finish within 15 minutes" })
      .where(and(eq(runs.status, "running"), lt(runs.startedAt, sql`now() - interval '15 minutes'`))),
    db.execute(alertAboutFailedRun),
    db.insert(runs).values({}).returning({ id: runs.id }),
  ]);
  return run!.id;
}

export async function finishRun(
  db: HttpDatabase,
  id: number,
  status: RunResult,
  summary: RunSummary,
): Promise<void> {
  await db.batch([
    db
      .update(runs)
      .set({ ...summary, status, finishedAt: sql`now()` })
      .where(eq(runs.id, id)),
    db.execute(alertAboutFailedRun),
  ]);
}
