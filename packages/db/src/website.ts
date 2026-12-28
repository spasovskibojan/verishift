import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Database } from "./lease.ts";
import { type ChangeDetails, changes, companies, runs, sources } from "./schema.ts";

export interface PublicChange {
  id: number;
  company: string;
  url: string;
  // When it happened according to an archive, or when we confirmed it.
  date: Date;
  details: ChangeDetails;
}

export interface SiteStats {
  companies: number;
  // Differences that are not worth a reader's time: A/B tests and unimportant changes.
  noise: number;
  lastRunAt: Date | null;
}

// Our own test page and hidden companies never reach the website.
const isPublic = and(eq(sources.isCanary, false), eq(companies.isHidden, false));

// The latest changes that matter, newest first.
export async function readPublicChanges(db: Database, limit: number): Promise<PublicChange[]> {
  const date = sql<Date>`coalesce(${changes.occurredAt}, ${changes.confirmedAt})`.mapWith(changes.confirmedAt);
  const rows = await db
    .select({ id: changes.id, company: companies.name, url: sources.url, date, details: changes.details })
    .from(changes)
    .innerJoin(sources, eq(sources.id, changes.sourceId))
    .innerJoin(companies, eq(companies.id, sources.companyId))
    .where(
      and(
        isPublic,
        inArray(changes.state, ["confirmed", "extracted", "historical"]),
        eq(changes.isImportant, true),
        isNotNull(changes.details),
        isNotNull(date),
      ),
    )
    .orderBy(desc(date), desc(changes.id))
    .limit(limit);
  return rows.map(({ details, ...row }) => ({ ...row, details: details! }));
}

export async function readSiteStats(db: Database): Promise<SiteStats> {
  const [row] = await db
    .select({
      companies: sql<number>`count(DISTINCT ${companies.id})::int`,
      noise: sql<number>`(count(*) FILTER (WHERE ${changes.state} = 'ab_flip' OR ${changes.isImportant} = false))::int`,
      lastRunAt: sql<Date | null>`(SELECT max(${runs.finishedAt}) FROM ${runs})`.mapWith(runs.finishedAt),
    })
    .from(sources)
    .innerJoin(companies, eq(companies.id, sources.companyId))
    .leftJoin(changes, eq(changes.sourceId, sources.id))
    .where(isPublic);
  return row!;
}
