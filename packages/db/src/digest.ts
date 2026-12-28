import { sql } from "drizzle-orm";
import type { HttpDatabase } from "./database.ts";

const TIME_ZONE = "Europe/Skopje";
const SEND_HOUR = sql`interval '9 hours'`;

export interface DigestWeek {
  key: string;
  start: string;
  end: string;
  // "21 Dec – 28 Dec"
  days: string;
}

export interface WeekSummary {
  checks: number;
  failedChecks: number;
  failedRuns: number;
  noise: number;
  important: ChangedPage[];
  unimportant: ChangedPage[];
  // Pages that are blocked, unstable or no longer checked.
  problems: { company: string; status: string }[];
  // Active pages without one good answer in the last two days.
  silent: string[];
}

export interface ChangedPage {
  id: number;
  company: string;
}

// The week that ended last Monday at 09:00, if it has no digest yet. Asking on every run means that a missed Monday
// only delays the digest. A week without runs gets none.
export async function findDueDigest(db: HttpDatabase, now = new Date()): Promise<DigestWeek | null> {
  const { rows } = await db.execute<DigestWeek & Record<string, unknown>>(sql`
    WITH monday AS (
      SELECT date_trunc('week', ${now.toISOString()}::timestamptz AT TIME ZONE ${TIME_ZONE} - ${SEND_HOUR}) + ${SEND_HOUR} AS at
    ), week AS (
      SELECT 'digest:' || to_char(at, 'YYYY-MM-DD') AS key,
        (at - interval '7 days') AT TIME ZONE ${TIME_ZONE} AS start,
        at AT TIME ZONE ${TIME_ZONE} AS end,
        to_char(at - interval '7 days', 'FMDD Mon') || ' – ' || to_char(at, 'FMDD Mon') AS days
      FROM monday
    )
    SELECT key, start::text, "end"::text, days FROM week
    WHERE NOT EXISTS (SELECT 1 FROM alerts WHERE dedupe_key = week.key)
      AND EXISTS (SELECT 1 FROM runs WHERE started_at >= week.start AND started_at < week."end")
  `);
  return rows[0] ?? null;
}

// The lists leave out our own test page. The numbers come from whole runs, so they include it.
export async function readWeek(db: HttpDatabase, { start, end }: DigestWeek): Promise<WeekSummary> {
  const { rows } = await db.execute<{ summary: WeekSummary }>(sql`
    WITH week_runs AS (
      SELECT coalesce(sum(claimed), 0) AS checks, coalesce(sum(failed), 0) AS failed_checks,
        count(*) FILTER (WHERE status = 'failed') AS failed_runs, coalesce(sum(noise), 0) AS noise
      FROM runs WHERE started_at >= ${start}::timestamptz AND started_at < ${end}::timestamptz
    ), pages AS (
      SELECT sources.id, companies.name AS company, sources.status, sources.baseline_snapshot_id, sources.created_at
      FROM sources JOIN companies ON companies.id = sources.company_id
      WHERE NOT sources.is_canary
    ), confirmed AS (
      SELECT changes.id, pages.company, changes.is_important
      FROM alerts
      JOIN changes ON changes.id = alerts.change_id
      JOIN pages ON pages.id = changes.source_id
      WHERE alerts.kind = 'change' AND alerts.created_at >= ${start}::timestamptz AND alerts.created_at < ${end}::timestamptz
    )
    SELECT jsonb_build_object(
      'checks', checks,
      'failedChecks', failed_checks,
      'failedRuns', failed_runs,
      'noise', noise,
      'important', (
        SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'company', company) ORDER BY id), '[]')
        FROM confirmed WHERE is_important IS NOT FALSE
      ),
      'unimportant', (
        SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'company', company) ORDER BY id), '[]')
        FROM confirmed WHERE is_important IS FALSE
      ),
      'problems', (
        SELECT coalesce(jsonb_agg(jsonb_build_object('company', company, 'status', status) ORDER BY company), '[]')
        FROM pages WHERE status <> 'active'
      ),
      'silent', (
        SELECT coalesce(jsonb_agg(company ORDER BY company), '[]')
        FROM pages LEFT JOIN snapshots ON snapshots.id = pages.baseline_snapshot_id
        WHERE status = 'active' AND coalesce(snapshots.last_seen_at, pages.created_at) < now() - interval '2 days'
      )
    ) AS summary
    FROM week_runs
  `);
  return rows[0]!.summary;
}

export async function saveDigest(db: HttpDatabase, { key }: DigestWeek, text: string): Promise<void> {
  await db.execute(sql`
    INSERT INTO alerts (kind, dedupe_key, detail) VALUES ('digest', ${key}, ${text})
    ON CONFLICT (dedupe_key) DO NOTHING
  `);
}
