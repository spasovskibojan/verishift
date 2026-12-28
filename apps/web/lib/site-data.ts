import { connect, type PublicChange, readPublicChanges, readSiteStats, type SiteStats } from "@verishift/db";

const LATEST = 50;

// Runs once, when the site is built.
export async function readHomePage(): Promise<{ changes: PublicChange[]; stats: SiteStats }> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is missing. Locally: pnpm db:login web_reader");

  const db = connect(url);
  const [changes, stats] = await Promise.all([readPublicChanges(db, LATEST), readSiteStats(db)]);
  // An empty site must never replace a good one.
  if (changes.length === 0 || stats.companies === 0) throw new Error("The database has nothing to show, so the site is not built");
  return { changes, stats };
}
