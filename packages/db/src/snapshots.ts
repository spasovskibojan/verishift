import type { Block } from "@verishift/core";
import { and, eq, sql } from "drizzle-orm";
import type { HttpDatabase } from "./database.ts";
import { CHECK_INTERVAL } from "./lease.ts";
import { snapshots, sources } from "./schema.ts";

const KEPT_RAW_PAGES = 2;
const RECHECK_INTERVAL = sql`interval '30 minutes'`;
const UNSTABLE_INTERVAL = sql`interval '7 days'`;

export interface VersionKey {
  sourceId: number;
  canonVersion: number;
  contentHash: string;
}

export interface NewVersion extends VersionKey {
  // The lease of the claimed source: without it nothing is saved.
  lease: string;
  outcome: "baseline" | "candidate" | "confirmed";
  candidateStreak: number;
  // Hashes of the blocks that are only in the baseline or only in this version.
  changedBlocks: string[];
  blocks: Block[];
  blockHashes: string[];
  // Null when the version already has its stored HTML.
  rawKey: string | null;
  etag: string | null;
  lastModified: string | null;
}

export interface SavedVersion {
  // False when the lease was gone, because the check came too late or ran twice.
  isSaved: boolean;
  // Stored pages that no version points to any more.
  staleKeys: string[];
}

export async function hasRawPage(db: HttpDatabase, version: VersionKey): Promise<boolean> {
  const [row] = await db.select({ rawKey: snapshots.rawKey }).from(snapshots).where(isVersion(version));
  return Boolean(row?.rawKey);
}

// Saves one version of a page in one transaction. An open candidate is confirmed by the same version and closed as
// noise by any other one. A confirmed change gets its alert here.
export async function saveVersion(db: HttpDatabase, version: NewVersion): Promise<SavedVersion> {
  const { sourceId, lease, outcome, canonVersion, contentHash, blocks, blockHashes, rawKey, etag, lastModified } = version;
  const isLeased = hasLease(sourceId, lease);
  const isBaseline = outcome !== "candidate";
  const versionId = sql`(SELECT ${snapshots.id} FROM ${snapshots} WHERE ${isVersion(version)})`;

  const [locked, , , , , pruned] = await db.batch([
    // Locked until the end, so the lease can't change between the queries below.
    db.execute(sql`SELECT id FROM sources WHERE ${isLeased} FOR UPDATE`),
    db.execute(sql`
      INSERT INTO snapshots (source_id, origin, http_status, canon_version, content_hash, blocks, block_hashes, raw_key)
      SELECT id, 'live'::snapshot_origin, 200, ${canonVersion}::integer, ${contentHash},
        ${JSON.stringify(blocks)}::jsonb, ${JSON.stringify(blockHashes)}::jsonb, ${rawKey}
      FROM sources WHERE ${isLeased}
      ON CONFLICT (source_id, canon_version, content_hash)
        DO UPDATE SET last_seen_at = now(), raw_key = coalesce(snapshots.raw_key, excluded.raw_key)
    `),
    db.execute(sql`
      WITH closed AS (
        UPDATE changes
        SET state = ${outcome === "confirmed" ? "confirmed" : "ab_flip"}::change_state,
          confirmed_at = CASE WHEN ${outcome === "confirmed"}::boolean THEN now() END,
          -- Copied, because the old version gets a new date when it comes back one day.
          previous_seen_at = CASE WHEN ${outcome === "confirmed"}::boolean THEN old.last_seen_at END
        FROM sources, snapshots old
        WHERE ${isLeased} AND changes.source_id = sources.id AND changes.state = 'candidate' AND old.id = changes.prev_snapshot_id
        RETURNING changes.id, changes.source_id, changes.state
      )
      INSERT INTO alerts (kind, dedupe_key, source_id, change_id)
      SELECT 'change', 'change:' || id, source_id, id FROM closed WHERE state = 'confirmed'
      ON CONFLICT (dedupe_key) DO NOTHING
    `),
    db.execute(sql`
      INSERT INTO changes (source_id, prev_snapshot_id, new_snapshot_id, recheck_at, changed_blocks)
      SELECT id, baseline_snapshot_id, ${versionId}, now() + ${RECHECK_INTERVAL}, ${JSON.stringify(version.changedBlocks)}::jsonb
      FROM sources WHERE ${isLeased} AND ${outcome === "candidate"}::boolean
    `),
    db
      .update(sources)
      .set({
        // The validators belong to the baseline, so they are saved only together with it.
        ...(isBaseline ? { baselineSnapshotId: versionId, etag, lastModified } : {}),
        // An unstable page stays unstable until one of its changes is confirmed.
        ...(isBaseline
          ? { status: "active" as const, statusReason: null }
          : {
              status: sql`CASE WHEN ${sources.status} = 'unstable' THEN ${sources.status} ELSE 'active' END`,
              statusReason: sql`CASE WHEN ${sources.status} = 'unstable' THEN ${sources.statusReason} END`,
            }),
        candidateStreak: version.candidateStreak,
        nextCheckAt: sql`now() + ${isBaseline ? CHECK_INTERVAL : RECHECK_INTERVAL}`,
        leaseUntil: null,
        failCount: 0,
      })
      .where(isLeased),
    db.execute<{ raw_key: string }>(sql`
      WITH latest AS (
        SELECT id FROM snapshots
        WHERE source_id = ${sourceId} AND raw_key IS NOT NULL
        ORDER BY last_seen_at DESC, id DESC
        LIMIT ${KEPT_RAW_PAGES}
      ), stale AS (
        SELECT id, raw_key FROM snapshots
        WHERE source_id = ${sourceId}
          AND raw_key IS NOT NULL
          AND id NOT IN (SELECT id FROM latest)
          AND NOT EXISTS (SELECT 1 FROM sources WHERE sources.baseline_snapshot_id = snapshots.id)
          AND NOT EXISTS (
            SELECT 1 FROM changes WHERE changes.new_snapshot_id = snapshots.id AND changes.state = 'candidate'
          )
      )
      UPDATE snapshots SET raw_key = NULL FROM stale WHERE snapshots.id = stale.id RETURNING stale.raw_key
    `),
  ]);
  return { isSaved: locked.rows.length > 0, staleKeys: pruned.rows.map((row) => row.raw_key) };
}

// A page that changes on every load stores nothing more and is tried again after a week. Only the first time is news.
export async function saveUnstable(db: HttpDatabase, { id, lease }: { id: number; lease: string }): Promise<void> {
  await db.execute(sql`
    WITH leased AS MATERIALIZED (
      SELECT id, status FROM sources WHERE ${hasLease(id, lease)} FOR UPDATE
    ), updated AS (
      UPDATE sources
      SET status = 'unstable',
        status_reason = 'changes_on_every_check',
        candidate_streak = 0,
        next_check_at = now() + ${UNSTABLE_INTERVAL},
        lease_until = NULL,
        fail_count = 0
      FROM leased
      WHERE sources.id = leased.id
    ), closed AS (
      UPDATE changes SET state = 'ab_flip'
      FROM leased
      WHERE changes.source_id = leased.id AND changes.state = 'candidate'
    )
    INSERT INTO alerts (kind, dedupe_key, source_id)
    SELECT 'source_unstable', 'source_unstable:' || id || ':' || ${lease}::text, id FROM leased WHERE status <> 'unstable'
    ON CONFLICT (dedupe_key) DO NOTHING
  `);
}

export interface RecleanedBaseline extends VersionKey {
  oldBaselineId: number;
  blocks: Block[];
  blockHashes: string[];
}

// Swaps a baseline for the same page read by another cleaner version. It is not a change of the page, so the
// new row keeps the old dates. The stored HTML moves with it, because two rows must never share one key.
export async function replaceBaseline(db: HttpDatabase, baseline: RecleanedBaseline): Promise<void> {
  const { oldBaselineId, sourceId, canonVersion, contentHash, blocks, blockHashes } = baseline;
  const newBaseline = (column: "id" | "raw_key") =>
    sql`(SELECT ${sql.identifier(column)} FROM ${snapshots} WHERE ${isVersion(baseline)})`;

  await db.batch([
    db.execute(sql`
      INSERT INTO snapshots (source_id, fetched_at, last_seen_at, origin, http_status, raw_key,
        canon_version, content_hash, blocks, block_hashes)
      SELECT source_id, fetched_at, last_seen_at, origin, http_status, raw_key,
        ${canonVersion}::integer, ${contentHash}, ${JSON.stringify(blocks)}::jsonb, ${JSON.stringify(blockHashes)}::jsonb
      FROM snapshots WHERE id = ${oldBaselineId}
      ON CONFLICT (source_id, canon_version, content_hash)
        DO UPDATE SET last_seen_at = greatest(snapshots.last_seen_at, excluded.last_seen_at), raw_key = coalesce(snapshots.raw_key, excluded.raw_key)
    `),
    db
      .update(sources)
      .set({ baselineSnapshotId: newBaseline("id") })
      .where(and(eq(sources.id, sourceId), eq(sources.baselineSnapshotId, oldBaselineId))),
    db
      .update(snapshots)
      .set({ rawKey: null })
      .where(and(eq(snapshots.id, oldBaselineId), eq(snapshots.rawKey, newBaseline("raw_key")))),
  ]);
}

function isVersion({ sourceId, canonVersion, contentHash }: VersionKey) {
  return and(
    eq(snapshots.sourceId, sourceId),
    eq(snapshots.canonVersion, canonVersion),
    eq(snapshots.contentHash, contentHash),
  );
}

function hasLease(sourceId: number, lease: string) {
  return sql`sources.id = ${sourceId} AND sources.lease_until = ${lease}::timestamptz`;
}
