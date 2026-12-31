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

// Our own test page and hidden companies never reach the website.
const isPublic = and(eq(sources.isCanary, false), eq(companies.isHidden, false));

// The changes that matter, newest first.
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
      noise: sql<number>`(count(*) FILTER (WHERE ${changes.state} = 'ab_flip' OR (${changes.state} = 'confirmed' AND ${changes.isImportant} = false)))::int`,
      lastRunAt: sql<Date | null>`(SELECT max(${runs.finishedAt}) FROM ${runs} WHERE ${runs.status} = 'succeeded' AND ${runs.fetched} > 0)`.mapWith(runs.finishedAt),
    })
    .from(sources)
    .innerJoin(companies, eq(companies.id, sources.companyId))
    .leftJoin(changes, eq(changes.sourceId, sources.id))
    .where(isPublic);
  return row!;
}
