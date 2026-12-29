import { withoutControlCharacters } from "@verishift/core";
import {
  type ChangeDetails,
  connect,
  type PublicChange,
  type PublicCompany,
  readPublicChanges,
  readPublicCompanies,
  readSiteStats,
  type SiteStats,
} from "@verishift/db";

export interface SiteData {
  changes: PublicChange[];
  companies: PublicCompany[];
  stats: SiteStats;
}

let siteData: Promise<SiteData> | undefined;

// All pages share one answer, because the free database allows only a few gigabytes of traffic a month.
export function readSiteData(): Promise<SiteData> {
  siteData ??= loadSiteData();
  return siteData;
}

async function loadSiteData(): Promise<SiteData> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is missing. Locally: pnpm db:login web_reader");

  const db = connect(url);
  const [changes, companies, stats] = await Promise.all([readPublicChanges(db), readPublicCompanies(db), readSiteStats(db)]);
  // An empty site must never replace a good one.
  if (changes.length === 0 || companies.length === 0) throw new Error("The database has nothing to show, so the site is not built");
  return { changes: changes.map((change) => ({ ...change, details: readable(change.details) })), companies, stats };
}

function readable({ sections, reordered }: ChangeDetails): ChangeDetails {
  const all = (lines: string[]) => lines.map(withoutControlCharacters);
  return {
    sections: sections.map(({ heading, removed, added }) => ({
      heading: withoutControlCharacters(heading),
      removed: all(removed),
      added: all(added),
    })),
    reordered: all(reordered),
  };
}
