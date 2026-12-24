import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

export const CLAIM_LIMIT = 8;

// Works with the HTTP driver in the Worker and inside a transaction in the tests.
export type Database = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

export interface Baseline {
  id: number;
  contentHash: string;
  canonVersion: number;
  rawKey: string | null;
}

export interface ClaimedSource {
  id: number;
  url: string;
  etag: string | null;
  lastModified: string | null;
  baseline: Baseline | null;
  hasOpenCandidate: boolean;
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
    ), claimed AS (
      UPDATE sources
      SET lease_until = now() + interval '10 minutes'
      FROM due
      WHERE sources.id = due.id
      RETURNING sources.id, sources.url, sources.etag, sources.last_modified, sources.baseline_snapshot_id
    )
    SELECT claimed.id, claimed.url, claimed.etag, claimed.last_modified,
      baseline.id AS baseline_id, baseline.content_hash, baseline.canon_version, baseline.raw_key,
      EXISTS (
        SELECT 1 FROM changes WHERE changes.source_id = claimed.id AND changes.state = 'candidate'
      ) AS has_open_candidate
    FROM claimed
    LEFT JOIN snapshots baseline ON baseline.id = claimed.baseline_snapshot_id
  `)) as unknown as { rows: ClaimedRow[] };

  return rows.map((row) => ({
    id: Number(row.id),
    url: row.url,
    etag: row.etag,
    lastModified: row.last_modified,
    baseline:
      row.baseline_id === null || row.content_hash === null || row.canon_version === null
        ? null
        : { id: Number(row.baseline_id), contentHash: row.content_hash, canonVersion: row.canon_version, rawKey: row.raw_key },
    hasOpenCandidate: row.has_open_candidate,
  }));
}

// The driver returns bigint columns of a raw query as strings.
interface ClaimedRow {
  id: string;
  url: string;
  etag: string | null;
  last_modified: string | null;
  baseline_id: string | null;
  content_hash: string | null;
  canon_version: number | null;
  raw_key: string | null;
  has_open_candidate: boolean;
}
