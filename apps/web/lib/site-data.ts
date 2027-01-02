import { type ClaimedValue, withoutControlCharacters } from "@verishift/core";
import {
  type ChangeDetails,
  connect,
  type DayStatus,
  type PublicChange,
  type PublicCompany,
  readDailyStatus,
  readPublicChanges,
  readPublicCompanies,
  readSiteStats,
  type SiteStats,
} from "@verishift/db";

export interface SiteData {
  changes: PublicChange[];
  companies: PublicCompany[];
  stats: SiteStats;
  days: DayStatus[];
}

export const MAX_STATUS_DAYS = 30;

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
  const [changes, companies, stats, days] = await Promise.all([
    readPublicChanges(db),
    readPublicCompanies(db),
    readSiteStats(db),
    readDailyStatus(db, MAX_STATUS_DAYS),
  ]);
  // An empty site must never replace a good one.
  if (changes.length === 0 || companies.length === 0) throw new Error("The database has nothing to show, so the site is not built");
  const readableChanges = changes.map((change) => ({
    ...change,
    details: readable(change.details),
    sentence: change.sentence && withoutControlCharacters(change.sentence),
    highlights: change.highlights.map(({ type, text }) => ({ type, text: withoutControlCharacters(text) })),
  }));
  return { changes: readableChanges, companies, stats, days };
}

function readable({ sections, reordered, claims = [] }: ChangeDetails): ChangeDetails {
  const all = (lines: string[]) => lines.map(withoutControlCharacters);
  return {
    sections: sections.map(({ heading, removed, added }) => ({
      heading: withoutControlCharacters(heading),
      removed: all(removed),
      added: all(added),
    })),
    reordered: all(reordered),
    claims: claims.map((claim) => ({ ...claim, plan: claim.plan && withoutControlCharacters(claim.plan), before: readableValue(claim.before), after: readableValue(claim.after) })),
  };
}

function readableValue(value: ClaimedValue | null): ClaimedValue | null {
  return value && { ...value, line: withoutControlCharacters(value.line) };
}
