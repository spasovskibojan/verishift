import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Database } from "./lease.ts";
import { type ChangeDetails, changes, companies, type Highlight, runs, sources, type sourceStatus } from "./schema.ts";

export interface PublicChange {
  id: number;
  company: string;
  slug: string;
  url: string;
  // When it happened according to an archive, or when we confirmed it.
  date: Date;
  // Found in an archive: it happened between `previousSeenAt` and `date`, and no second check confirmed it.
  isHistorical: boolean;
  previousSeenAt: Date | null;
  // When our first check saw the new version. Says nothing about a historical change.
  firstSeenAt: Date;
  details: ChangeDetails;
  // What changed in one checked sentence, when there is one.
  sentence: string | null;
  highlights: Highlight[];
  isMinor: boolean;
}

export interface PublicCompany {
  name: string;
  slug: string;
  url: string;
  status: (typeof sourceStatus.enumValues)[number];
  followedSince: Date;
}

export interface SiteStats {
  companies: number;
  // Differences of our own checks that are not worth a reader's time: A/B tests and unimportant changes.
  noise: number;
  // Of the runs that read a page without a failure of our own.
  lastRunAt: Date | null;
}

export interface DayStatus {
  // "2026-12-31", in UTC.
  day: string;
  runs: number;
  failedRuns: number;
  // Of every page we read, also of those that are not on the website.
  checks: number;
  failedChecks: number;
  // The same as in SiteStats.
  noise: number;
}

// Our own test page and hidden companies never reach the website.
const isPublic = and(eq(sources.isCanary, false), eq(companies.isHidden, false));
// A/B tests and unimportant changes of our own checks.
const isNoise = sql`(${changes.state} = 'ab_flip' OR (${changes.state} = 'confirmed' AND ${changes.isImportant} = false))`;

// The changes that matter, newest first. One without a checked sentence waits, because its single lines can mislead.
export async function readPublicChanges(db: Database): Promise<PublicChange[]> {
  const date = sql<Date>`coalesce(${changes.occurredAt}, ${changes.confirmedAt})`.mapWith(changes.confirmedAt);
  const rows = await db
    .select({
      id: changes.id,
      company: companies.name,
      slug: companies.slug,
      url: sources.url,
      date,
      isHistorical: sql<boolean>`${changes.state} = 'historical'`,
      previousSeenAt: changes.previousSeenAt,
      firstSeenAt: changes.createdAt,
      details: changes.details,
      sentence: changes.sentence,
      highlights: changes.highlights,
      isMinor: changes.isMinor,
    })
    .from(changes)
    .innerJoin(sources, eq(sources.id, changes.sourceId))
    .innerJoin(companies, eq(companies.id, sources.companyId))
    .where(
      and(
        isPublic,
        inArray(changes.state, ["confirmed", "extracted", "historical"]),
        eq(changes.isImportant, true),
        isNotNull(changes.details),
        isNotNull(changes.sentence),
        isNotNull(date),
      ),
    )
    .orderBy(desc(date), desc(changes.id));
  return rows.map(({ details, ...row }) => ({ ...row, details: details! }));
}

export async function readPublicCompanies(db: Database): Promise<PublicCompany[]> {
  return db
    .select({ name: companies.name, slug: companies.slug, url: sources.url, status: sources.status, followedSince: sources.createdAt })
    .from(sources)
    .innerJoin(companies, eq(companies.id, sources.companyId))
    .where(and(isPublic, eq(sources.kind, "pricing")))
    .orderBy(sql`lower(${companies.name})`);
}

export async function readSiteStats(db: Database): Promise<SiteStats> {
  const [row] = await db
    .select({
      companies: sql<number>`count(DISTINCT ${companies.id})::int`,
      noise: sql<number>`(count(*) FILTER (WHERE ${isNoise}))::int`,
      lastRunAt: sql<Date | null>`(SELECT max(${runs.finishedAt}) FROM ${runs} WHERE ${runs.status} = 'succeeded' AND ${runs.fetched} > 0)`.mapWith(runs.finishedAt),
    })
    .from(sources)
    .innerJoin(companies, eq(companies.id, sources.companyId))
    .leftJoin(changes, eq(changes.sourceId, sources.id))
    .where(isPublic);
  return row!;
}

// The last full days since the first run, newest first. A day without runs is listed too, so an outage can't hide.
export async function readDailyStatus(db: Database, maxDays: number): Promise<DayStatus[]> {
  const { rows } = (await db.execute(sql`
    WITH days AS (
      SELECT generate_series(
        greatest((min(started_at) AT TIME ZONE 'UTC')::date, (now() AT TIME ZONE 'UTC')::date - ${maxDays}::int),
        (now() AT TIME ZONE 'UTC')::date - 1,
        interval '1 day'
      )::date AS day
      FROM runs HAVING count(*) > 0
    ), run_days AS (
      SELECT (started_at AT TIME ZONE 'UTC')::date AS day, count(*) AS runs, count(*) FILTER (WHERE status = 'failed') AS failed_runs,
        sum(claimed) AS checks, sum(failed) AS failed_checks
      FROM runs GROUP BY 1
    ), noise_days AS (
      SELECT (coalesce(${changes.confirmedAt}, ${changes.createdAt}) AT TIME ZONE 'UTC')::date AS day, count(*) AS noise
      FROM ${changes}
      JOIN ${sources} ON ${sources.id} = ${changes.sourceId}
      JOIN ${companies} ON ${companies.id} = ${sources.companyId}
      WHERE ${isPublic} AND ${isNoise}
      GROUP BY 1
    )
    SELECT days.day::text AS day, coalesce(runs, 0)::int AS runs, coalesce(failed_runs, 0)::int AS "failedRuns",
      coalesce(checks, 0)::int AS checks, coalesce(failed_checks, 0)::int AS "failedChecks", coalesce(noise, 0)::int AS noise
    FROM days LEFT JOIN run_days ON run_days.day = days.day LEFT JOIN noise_days ON noise_days.day = days.day
    ORDER BY days.day DESC
  `)) as unknown as { rows: DayStatus[] };
  return rows;
}
