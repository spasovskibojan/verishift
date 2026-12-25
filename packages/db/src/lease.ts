import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

export const CLAIM_LIMIT = 8;
const ROBOTS_INTERVAL = sql`interval '7 days'`;
export const CHECK_INTERVAL = sql`interval '6 hours'`;

// Works with the HTTP driver in the Worker and inside a transaction in the tests.
export type Database = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

export interface Baseline {
  id: number;
  contentHash: string;
  canonVersion: number;
  rawKey: string | null;
  blockHashes: string[];
}

// A change that was seen once and waits for its recheck.
export interface Candidate {
  contentHash: string;
  canonVersion: number;
}

export interface ClaimedSource {
  id: number;
  url: string;
  // The exact end of the reservation. Results are saved only while it is still the same.
  lease: string;
  etag: string | null;
  lastModified: string | null;
  baseline: Baseline | null;
  candidate: Candidate | null;
  candidateStreak: number;
  failCount: number;
  isRobotsCheckDue: boolean;
}

// Reserves due pages for one run. SKIP LOCKED passes over rows that another run is reserving right
// now, and the lease keeps them reserved after its transaction ends. A crashed run loses it after 10 min.
// Rechecks go first: with more due pages than places they would wait for another tick.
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
      ORDER BY (candidate_streak > 0) DESC, next_check_at
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    ), claimed AS (
      UPDATE sources
      SET lease_until = now() + interval '10 minutes'
      FROM due
      WHERE sources.id = due.id
      RETURNING sources.id, sources.url, sources.etag, sources.last_modified, sources.baseline_snapshot_id,
        sources.lease_until::text AS lease, sources.candidate_streak, sources.fail_count,
        (sources.robots_checked_at IS NULL OR sources.robots_checked_at < now() - ${ROBOTS_INTERVAL}) AS is_robots_check_due
    )
    SELECT claimed.id, claimed.url, claimed.lease, claimed.etag, claimed.last_modified,
      claimed.candidate_streak, claimed.fail_count, claimed.is_robots_check_due,
      baseline.id AS baseline_id, baseline.content_hash, baseline.canon_version, baseline.raw_key, baseline.block_hashes,
      candidate.content_hash AS candidate_hash, candidate.canon_version AS candidate_version
    FROM claimed
    LEFT JOIN snapshots baseline ON baseline.id = claimed.baseline_snapshot_id
    LEFT JOIN changes ON changes.source_id = claimed.id AND changes.state = 'candidate'
    LEFT JOIN snapshots candidate ON candidate.id = changes.new_snapshot_id
  `)) as unknown as { rows: ClaimedRow[] };

  return rows.map((row) => ({
    id: Number(row.id),
    url: row.url,
    lease: row.lease,
    etag: row.etag,
    lastModified: row.last_modified,
    baseline:
      row.baseline_id === null || row.content_hash === null || row.canon_version === null || row.block_hashes === null
        ? null
        : {
            id: Number(row.baseline_id),
            contentHash: row.content_hash,
            canonVersion: row.canon_version,
            rawKey: row.raw_key,
            blockHashes: row.block_hashes,
          },
    candidate:
      row.candidate_hash === null || row.candidate_version === null
        ? null
        : { contentHash: row.candidate_hash, canonVersion: row.candidate_version },
    candidateStreak: row.candidate_streak,
    failCount: row.fail_count,
    isRobotsCheckDue: row.is_robots_check_due,
  }));
}

// The driver returns bigint columns of a raw query as strings.
interface ClaimedRow {
  id: string;
  url: string;
  lease: string;
  etag: string | null;
  last_modified: string | null;
  baseline_id: string | null;
  content_hash: string | null;
  canon_version: number | null;
  raw_key: string | null;
  block_hashes: string[] | null;
  candidate_hash: string | null;
  candidate_version: number | null;
  candidate_streak: number;
  fail_count: number;
  is_robots_check_due: boolean;
}
