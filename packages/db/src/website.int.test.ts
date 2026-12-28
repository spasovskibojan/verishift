import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { describe, expect, it } from "vitest";
import type { Database } from "./lease.ts";
import { changes, companies, snapshots, sources } from "./schema.ts";
import { devUrl } from "./testing/dev-database.ts";
import { readPublicChanges, readSiteStats } from "./website.ts";

describe.skipIf(!devUrl)("the data of the website on Neon dev", { timeout: 60_000 }, () => {
  // Rolled back at the end, because these companies are not hidden.
  const inTransaction = async (run: (tx: Database) => Promise<void>) => {
    const pool = new Pool({ connectionString: devUrl });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await run(drizzle(client));
    } finally {
      await client.query("ROLLBACK");
      client.release();
      await pool.end();
    }
  };

  const details = { sections: [{ heading: "Pro", removed: ["$20"], added: ["$25"] }], reordered: [] };
  const confirmed = { state: "confirmed" as const, isImportant: true, details, confirmedAt: new Date("2026-12-25T10:00:00Z") };

  const addCompany = async (tx: Database, rows: Partial<typeof changes.$inferInsert>[], { isHidden = false, isCanary = false } = {}) => {
    const name = `website-test-${crypto.randomUUID()}`;
    const url = `https://${name}.example/pricing`;
    const [company] = await tx.insert(companies).values({ name, slug: name, website: url, isHidden }).returning();
    const [source] = await tx.insert(sources).values({ companyId: company!.id, url, normalizedUrl: url, kind: "pricing", isCanary }).returning();
    const sourceId = source!.id;
    const [snapshot] = await tx
      .insert(snapshots)
      .values({ sourceId, origin: "live", httpStatus: 200, canonVersion: 1, contentHash: "a", blocks: [], blockHashes: [] })
      .returning();
    const versions = { prevSnapshotId: snapshot!.id, newSnapshotId: snapshot!.id };
    if (rows.length > 0) await tx.insert(changes).values(rows.map((row) => ({ sourceId, ...versions, changedBlocks: [], ...row })));
    return { name, url };
  };
  const readAll = (tx: Database) => readPublicChanges(tx, 10_000);

  it("shows only important changes that are certain, newest first", () =>
    inTransaction(async (tx) => {
      const { name, url } = await addCompany(tx, [
        confirmed,
        { ...confirmed, state: "historical", confirmedAt: null, occurredAt: new Date("2026-05-01T00:00:00Z") },
        { ...confirmed, state: "extracted", confirmedAt: new Date("2026-12-26T10:00:00Z") },
        { ...confirmed, isImportant: false },
        { ...confirmed, isImportant: null },
        { ...confirmed, state: "ab_flip" },
        { state: "candidate" },
      ]);
      const shown = (await readAll(tx)).filter(({ company }) => company === name);
      expect(shown.map(({ date }) => date.toISOString())).toEqual(["2026-12-26T10:00:00.000Z", "2026-12-25T10:00:00.000Z", "2026-05-01T00:00:00.000Z"]);
      expect(shown[1]).toEqual({ id: expect.any(Number), company: name, url, date: confirmed.confirmedAt, details });
    }));

  it("never shows our test page or a hidden company", () =>
    inTransaction(async (tx) => {
      const before = await readSiteStats(tx);
      const names = [await addCompany(tx, [confirmed], { isCanary: true }), await addCompany(tx, [confirmed], { isHidden: true })].map(({ name }) => name);
      expect((await readAll(tx)).filter(({ company }) => names.includes(company))).toEqual([]);
      expect(await readSiteStats(tx)).toEqual(before);
    }));

  it("counts companies once and noise without the changes that matter", () =>
    inTransaction(async (tx) => {
      const before = await readSiteStats(tx);
      await addCompany(tx, [confirmed, { ...confirmed, isImportant: false }, { state: "ab_flip" }, { state: "candidate" }]);
      await addCompany(tx, []);
      const after = await readSiteStats(tx);
      expect([after.companies - before.companies, after.noise - before.noise]).toEqual([2, 2]);
    }));
});
