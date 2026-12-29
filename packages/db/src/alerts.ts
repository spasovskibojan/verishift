import type { Block } from "@verishift/core";
import { sql } from "drizzle-orm";
import type { HttpDatabase } from "./database.ts";
import type { Database } from "./lease.ts";
import type { alertKind, ChangeDetails } from "./schema.ts";

// Each alert can need 4 requests, and Cloudflare allows 50 in one run.
export const ALERT_LIMIT = 7;
// Longer than one run needs to send all its alerts.
const RESERVATION = sql`interval '5 minutes'`;

export type AlertKind = (typeof alertKind.enumValues)[number];

export interface PendingAlert {
  id: number;
  kind: AlertKind;
  detail: string | null;
  createdAt: Date;
  // Null for messages about the whole system.
  source: { company: string; url: string; isCanary: boolean } | null;
  change: { id: number; isJudged: boolean; before: Block[]; after: Block[] } | null;
}

// Takes pending alerts for one run. SKIP LOCKED and the reservation keep other runs away from them, and alerts of a
// crashed run come back by themselves. Alerts that keep failing go last, so they can't block the others.
export async function reserveAlerts(db: HttpDatabase, limit = ALERT_LIMIT): Promise<PendingAlert[]> {
  const { rows } = await db.execute<ReservedRow>(sql`
    WITH due AS MATERIALIZED (
      SELECT id FROM alerts
      WHERE status = 'pending' AND channel = 'telegram' AND next_attempt_at <= now()
      ORDER BY attempts, id
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    ), reserved AS (
      UPDATE alerts
      SET attempts = attempts + 1, next_attempt_at = now() + ${RESERVATION}
      FROM due
      WHERE alerts.id = due.id
      RETURNING alerts.*
    )
    SELECT reserved.id, reserved.kind, reserved.detail, reserved.created_at::text, reserved.change_id,
      companies.name AS company, sources.url, sources.is_canary,
      changes.is_important IS NOT NULL AS is_judged, old.blocks AS before, new.blocks AS after
    FROM reserved
    LEFT JOIN sources ON sources.id = reserved.source_id
    LEFT JOIN companies ON companies.id = sources.company_id
    LEFT JOIN changes ON changes.id = reserved.change_id
    LEFT JOIN snapshots old ON old.id = changes.prev_snapshot_id
    LEFT JOIN snapshots new ON new.id = changes.new_snapshot_id
    ORDER BY reserved.id
  `);

  return rows.map((row) => ({
    id: Number(row.id),
    kind: row.kind,
    detail: row.detail,
    createdAt: new Date(row.created_at),
    source:
      row.company === null || row.url === null ? null : { company: row.company, url: row.url, isCanary: row.is_canary === true },
    change:
      row.change_id === null || row.before === null || row.after === null
        ? null
        : { id: Number(row.change_id), isJudged: row.is_judged, before: row.before, after: row.after },
  }));
}

export interface Judgment {
  alertId: number;
  changeId: number;
  isImportant: boolean;
  details: ChangeDetails;
}

// Remembers which changes matter and what the website shows of them. The alerts of the others are finished here, without a message.
export async function saveJudgments(db: HttpDatabase, judgments: Judgment[]): Promise<void> {
  if (judgments.length === 0) return;
  await db.execute(sql`
    WITH judged AS (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(judgments)}::jsonb)
        AS judgment("alertId" bigint, "changeId" bigint, "isImportant" boolean, details jsonb)
    ), updated AS (
      UPDATE changes SET is_important = judged."isImportant", details = judged.details
      FROM judged WHERE changes.id = judged."changeId"
    )
    UPDATE alerts SET status = 'skipped'
    FROM judged
    WHERE alerts.id = judged."alertId" AND NOT judged."isImportant" AND alerts.status = 'pending'
  `);
}

export async function markAlertSent(db: HttpDatabase, id: number): Promise<void> {
  await db.execute(sql`UPDATE alerts SET status = 'sent', sent_at = now(), last_error = NULL WHERE id = ${id}`);
}

// The alert stays pending, and a later run tries again.
export async function saveAlertError(db: HttpDatabase, id: number, error: string): Promise<void> {
  await db.execute(sql`UPDATE alerts SET last_error = ${error} WHERE id = ${id} AND status = 'pending'`);
}

// True when an alert could not be sent in two runs or has waited too long, so the messages themselves are broken.
export async function hasStuckAlerts(db: Database): Promise<boolean> {
  const { rows } = (await db.execute(sql`
    SELECT 1 FROM alerts
    WHERE status = 'pending' AND (attempts >= 2 OR created_at < now() - interval '2 hours')
    LIMIT 1
  `)) as unknown as { rows: unknown[] };
  return rows.length > 0;
}

// The driver returns bigint columns of a raw query as strings.
type ReservedRow = {
  id: string;
  kind: AlertKind;
  detail: string | null;
  created_at: string;
  change_id: string | null;
  company: string | null;
  url: string | null;
  is_canary: boolean | null;
  is_judged: boolean;
  before: Block[] | null;
  after: Block[] | null;
};
