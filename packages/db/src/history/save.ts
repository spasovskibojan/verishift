import { CANON_VERSION } from "@verishift/core";
import { sql } from "drizzle-orm";
import type { HttpDatabase } from "../database.ts";
import type { OldChange, OldVersion } from "./timeline.ts";

export interface SavedHistory {
  versions: number;
  changes: number;
  // Changes of an earlier import that the copies or the rules no longer show.
  removed: number;
}

// Saves the history of one page in one transaction and returns how many rows are different now. Safe to run again: a
// version that is already there stays as it is, also when our own checks saved it, and a change keeps its id. The
// verdict and the sentence stay only while the change shows the same lines. No alert is written.
// Needs the right to delete, so it runs as the owner of the database.
export async function saveHistory(
  db: HttpDatabase,
  sourceId: number,
  { versions, changes }: { versions: readonly OldVersion[]; changes: readonly OldChange[] },
): Promise<SavedHistory> {
  // A version that came back is saved with its first dates.
  const versionRows = [...new Map([...versions].reverse().map((version) => [version.contentHash, version])).values()];
  const changeRows = changes.map(({ before, after, changedBlocks, details }) => ({
    before: before.contentHash,
    after: after.contentHash,
    occurredAt: after.firstSeenAt,
    previousSeenAt: before.lastSeenAt,
    changedBlocks,
    details,
  }));

  const [savedVersions, savedChanges, removedChanges] = await db.batch([
    db.execute(sql`
      INSERT INTO snapshots (source_id, fetched_at, last_seen_at, origin, http_status, canon_version, content_hash, blocks, block_hashes)
      SELECT ${sourceId}::bigint, "firstSeenAt", "lastSeenAt", 'commoncrawl', 200, ${CANON_VERSION}::integer, "contentHash", blocks, "blockHashes"
      FROM jsonb_to_recordset(${JSON.stringify(versionRows)}::jsonb)
        AS version("firstSeenAt" timestamptz, "lastSeenAt" timestamptz, "contentHash" text, blocks jsonb, "blockHashes" jsonb)
      ON CONFLICT (source_id, canon_version, content_hash) DO NOTHING
      RETURNING id
    `),
    db.execute(sql`
      INSERT INTO changes (source_id, prev_snapshot_id, new_snapshot_id, state, changed_blocks, details, occurred_at, previous_seen_at)
      SELECT ${sourceId}::bigint, old.id, new.id, 'historical', "changedBlocks", details, "occurredAt", "previousSeenAt"
      FROM jsonb_to_recordset(${JSON.stringify(changeRows)}::jsonb)
        AS change(before text, after text, "occurredAt" timestamptz, "previousSeenAt" timestamptz, "changedBlocks" jsonb, details jsonb)
      JOIN snapshots old ON old.source_id = ${sourceId} AND old.canon_version = ${CANON_VERSION} AND old.content_hash = change.before
      JOIN snapshots new ON new.source_id = ${sourceId} AND new.canon_version = ${CANON_VERSION} AND new.content_hash = change.after
      ON CONFLICT (source_id, occurred_at) DO UPDATE SET
        prev_snapshot_id = excluded.prev_snapshot_id,
        new_snapshot_id = excluded.new_snapshot_id,
        previous_seen_at = excluded.previous_seen_at,
        changed_blocks = excluded.changed_blocks,
        details = excluded.details,
        is_important = CASE WHEN changes.details = excluded.details THEN changes.is_important END,
        sentence = CASE WHEN changes.details = excluded.details THEN changes.sentence END,
        highlights = CASE WHEN changes.details = excluded.details THEN changes.highlights ELSE '[]'::jsonb END,
        is_minor = changes.details = excluded.details AND changes.is_minor
      WHERE (changes.prev_snapshot_id, changes.new_snapshot_id, changes.previous_seen_at, changes.changed_blocks, changes.details)
        IS DISTINCT FROM (excluded.prev_snapshot_id, excluded.new_snapshot_id, excluded.previous_seen_at, excluded.changed_blocks, excluded.details)
      RETURNING id
    `),
    db.execute(sql`
      DELETE FROM changes
      WHERE source_id = ${sourceId} AND state = 'historical' AND occurred_at NOT IN (
        SELECT value::timestamptz FROM jsonb_array_elements_text(${JSON.stringify(changeRows.map(({ occurredAt }) => occurredAt))}::jsonb)
      )
      RETURNING id
    `),
  ]);
  return { versions: savedVersions.rows.length, changes: savedChanges.rows.length, removed: removedChanges.rows.length };
}
