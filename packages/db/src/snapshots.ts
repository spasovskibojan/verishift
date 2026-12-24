import type { Block } from "@verishift/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { HttpDatabase } from "./database.ts";
import { snapshots, sources } from "./schema.ts";

const KEPT_RAW_PAGES = 2;

export interface VersionKey {
  sourceId: number;
  canonVersion: number;
  contentHash: string;
}

export interface NewVersion extends VersionKey {
  blocks: Block[];
  blockHashes: string[];
  // Null when the version already has its stored HTML.
  rawKey: string | null;
  etag: string | null;
  lastModified: string | null;
}

export async function hasRawPage(db: HttpDatabase, version: VersionKey): Promise<boolean> {
  const [row] = await db.select({ rawKey: snapshots.rawKey }).from(snapshots).where(isVersion(version));
  return Boolean(row?.rawKey);
}

// Saves one version of a page in one transaction, safe to repeat. The first version of a source becomes
// its baseline. Returns the keys of stored pages that no version points to any more.
export async function saveVersion(db: HttpDatabase, version: NewVersion): Promise<string[]> {
  const { sourceId, canonVersion, contentHash, blocks, blockHashes, rawKey, etag, lastModified } = version;

  const [, , , pruned] = await db.batch([
    db
      .insert(snapshots)
      .values({ sourceId, canonVersion, contentHash, blocks, blockHashes, rawKey, origin: "live", httpStatus: 200 })
      .onConflictDoUpdate({
        target: [snapshots.sourceId, snapshots.canonVersion, snapshots.contentHash],
        set: { lastSeenAt: sql`now()`, rawKey: sql`coalesce(${snapshots.rawKey}, excluded.raw_key)` },
      }),
    // The validators belong to the baseline, so they are saved only together with it.
    db
      .update(sources)
      .set({
        baselineSnapshotId: sql`(SELECT ${snapshots.id} FROM ${snapshots} WHERE ${isVersion(version)})`,
        etag,
        lastModified,
      })
      .where(and(eq(sources.id, sourceId), isNull(sources.baselineSnapshotId))),
    db
      .update(sources)
      .set({
        nextCheckAt: sql`now() + interval '6 hours'`,
        leaseUntil: null,
        failCount: 0,
        status: "active",
        statusReason: null,
      })
      .where(eq(sources.id, sourceId)),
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
  return pruned.rows.map((row) => row.raw_key);
}

function isVersion({ sourceId, canonVersion, contentHash }: VersionKey) {
  return and(
    eq(snapshots.sourceId, sourceId),
    eq(snapshots.canonVersion, canonVersion),
    eq(snapshots.contentHash, contentHash),
  );
}
