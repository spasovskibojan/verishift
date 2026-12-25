import { inArray, sql } from "drizzle-orm";
import { CHECK_INTERVAL, type Database } from "./lease.ts";
import { sources } from "./schema.ts";

export interface UnchangedSource {
  id: number;
  lease: string;
  etag: string | null;
  lastModified: string | null;
}

export interface FailedSource {
  id: number;
  lease: string;
  reason: string;
  failCount: number;
  // Null keeps the status the page has.
  status: "blocked" | "dead" | null;
  waitSeconds: number;
}

// One query for all pages of a run, however many there are. An open candidate was only noise: the page shows its
// baseline again.
export async function saveUnchanged(db: Database, unchanged: UnchangedSource[]): Promise<void> {
  if (unchanged.length === 0) return;
  await db.execute(sql`
    WITH checked AS (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(unchanged)}::jsonb)
        AS source(id bigint, lease timestamptz, etag text, "lastModified" text)
    ), updated AS (
      UPDATE sources
      SET etag = checked.etag,
        last_modified = checked."lastModified",
        next_check_at = now() + ${CHECK_INTERVAL},
        lease_until = NULL,
        fail_count = 0,
        candidate_streak = 0,
        status = 'active',
        status_reason = NULL
      FROM checked
      WHERE sources.id = checked.id AND sources.lease_until = checked.lease
      RETURNING sources.id, sources.baseline_snapshot_id
    ), closed AS (
      UPDATE changes
      SET state = 'ab_flip'
      FROM updated
      WHERE changes.source_id = updated.id AND changes.state = 'candidate'
    )
    UPDATE snapshots
    SET last_seen_at = now()
    FROM updated
    WHERE snapshots.id = updated.baseline_snapshot_id
  `);
}

// Moves failed pages to the back of the queue. Otherwise they stay the oldest due rows and block the others.
// A page without its lease was saved after all, and only the answer got lost.
export async function saveFailures(db: Database, failed: FailedSource[]): Promise<void> {
  if (failed.length === 0) return;
  await db.execute(sql`
    UPDATE sources
    SET fail_count = failed."failCount",
      status = coalesce(failed.status, sources.status),
      status_reason = failed.reason,
      next_check_at = now() + make_interval(secs => failed."waitSeconds"),
      lease_until = NULL
    FROM jsonb_to_recordset(${JSON.stringify(failed)}::jsonb)
      AS failed(id bigint, lease timestamptz, reason text, "failCount" integer, status source_status, "waitSeconds" integer)
    WHERE sources.id = failed.id AND sources.lease_until = failed.lease
  `);
}

// Remembers when robots.txt last allowed a page.
export async function saveRobotsChecks(db: Database, sourceIds: number[]): Promise<void> {
  if (sourceIds.length === 0) return;
  await db.update(sources).set({ robotsCheckedAt: sql`now()` }).where(inArray(sources.id, sourceIds));
}
