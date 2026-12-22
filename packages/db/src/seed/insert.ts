import { inArray } from "drizzle-orm";
import type { NeonHttpDatabase } from "drizzle-orm/neon-http";
import { companies, sources } from "../schema.ts";
import type { SeedSource } from "./sources.ts";

// Existing rows are never changed, so running it again only adds what is missing.
export async function insertSources(db: NeonHttpDatabase, seed: SeedSource[]) {
  const seedCompanies = [...new Map(seed.map(({ company }) => [company.slug, company])).values()];
  const addedCompanies = await db
    .insert(companies)
    .values(seedCompanies)
    .onConflictDoNothing({ target: companies.slug })
    .returning({ id: companies.id });

  const slugs = seedCompanies.map(({ slug }) => slug);
  const rows = await db
    .select({ id: companies.id, slug: companies.slug })
    .from(companies)
    .where(inArray(companies.slug, slugs));
  const idBySlug = new Map(rows.map(({ id, slug }) => [slug, id]));

  const addedSources = await db
    .insert(sources)
    .values(
      seed.map(({ company, kind, url, normalizedUrl }) => {
        const companyId = idBySlug.get(company.slug);
        if (companyId === undefined) throw new Error(`Company not found: ${company.slug}`);
        return { companyId, kind, url, normalizedUrl };
      }),
    )
    .onConflictDoNothing({ target: sources.normalizedUrl })
    .returning({ id: sources.id });

  return { companies: addedCompanies.length, sources: addedSources.length };
}
