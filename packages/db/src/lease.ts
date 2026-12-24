import { inArray, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { sources } from "./schema.ts";

export const CLAIM_LIMIT = 8;

// Works with the HTTP driver in the Worker and inside a transaction in the tests.
export type Database = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

export interface ClaimedSource {
  id: number;
  url: string;
  etag: string | null;
  lastModified: string | null;
  baselineSnapshotId: number | null;
}

// Reserves due pages for one run. SKIP LOCKED passes over rows that another run is reserving right
// now, and the lease keeps them reserved after its transaction ends. A crashed run loses it after 10 min.
// The 5 min of tolerance: next_check_at is set seconds after a tick, so the page would miss the next one.
export async function claimDueSources(db: Database, limit = CLAIM_LIMIT): Promise<ClaimedSource[]> {
  const { rows } = (await db.execute(sql`
    WITH due AS MATERIALIZED (
      SELECT id
      FROM sources
      WHERE next_check_at <= now() + interval '5 minutes'
        AND (lease_until IS NULL OR lease_until < now())
        AND kind = 'pricing'
        AND status <> 'dead'
      ORDER BY next_check_at
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE sources
    SET lease_until = now() + interval '10 minutes'
    FROM due
    WHERE sources.id = due.id
    RETURNING sources.id, sources.url, sources.etag, sources.last_modified, sources.baseline_snapshot_id
  `)) as unknown as { rows: ClaimedRow[] };

  return rows.map((row) => ({
    id: Number(row.id),
    url: row.url,
    etag: row.etag,
    lastModified: row.last_modified,
    baselineSnapshotId: row.baseline_snapshot_id === null ? null : Number(row.baseline_snapshot_id),
  }));
}

// The driver returns bigint columns of a raw query as strings.
interface ClaimedRow {
  id: string;
  url: string;
  etag: string | null;
  last_modified: string | null;
  baseline_snapshot_id: string | null;
}

export async function scheduleNextCheck(db: Database, sourceIds: number[]): Promise<void> {
  if (sourceIds.length === 0) return;
  await db
    .update(sources)
    .set({ nextCheckAt: sql`now() + interval '6 hours'`, leaseUntil: null })
    .where(inArray(sources.id, sourceIds));
}
