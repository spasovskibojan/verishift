import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { describe, expect, it } from "vitest";
import type { Database } from "./lease.ts";
import { changes, companies, runs, snapshots, sources } from "./schema.ts";
import { devUrl } from "./testing/dev-database.ts";
import { readPublicChanges, readPublicCompanies, readSiteStats } from "./website.ts";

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
  const confirmed = { state: "confirmed" as const, isImportant: true, details, confirmedAt: new Date("2026-12-25T10:00:00Z"), previousSeenAt: new Date("2026-12-25T03:30:00Z") };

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
    return { name, url, since: source!.createdAt };
  };
  const readAll = readPublicChanges;

  it("shows only important changes that are certain, newest first", () =>
    inTransaction(async (tx) => {
      const { name, url } = await addCompany(tx, [
        { ...confirmed, sentence: "Pro costs more.", highlights: [{ type: "feature", text: "SSO" }], isMinor: true },
        { ...confirmed, state: "historical", confirmedAt: null, occurredAt: new Date("2026-05-01T00:00:00Z") },
        { ...confirmed, state: "extracted", confirmedAt: new Date("2026-12-26T10:00:00Z") },
        { ...confirmed, isImportant: false },
        { ...confirmed, isImportant: null },
        { ...confirmed, state: "ab_flip" },
        { state: "candidate" },
      ]);
      const shown = (await readAll(tx)).filter(({ company }) => company === name);
      expect(shown.map(({ date }) => date.toISOString())).toEqual(["2026-12-26T10:00:00.000Z", "2026-12-25T10:00:00.000Z", "2026-05-01T00:00:00.000Z"]);
      expect(shown.map(({ isHistorical }) => isHistorical)).toEqual([false, false, true]);
      const dates = { date: confirmed.confirmedAt, previousSeenAt: confirmed.previousSeenAt, firstSeenAt: expect.any(Date) };
      expect(shown[1]).toEqual({ id: expect.any(Number), company: name, slug: name, url, isHistorical: false, ...dates, details, sentence: "Pro costs more.", highlights: [{ type: "feature", text: "SSO" }], isMinor: true });
      expect(shown[0]).toMatchObject({ sentence: null, highlights: [], isMinor: false });
    }));

  it("never shows our test page or a hidden company", () =>
    inTransaction(async (tx) => {
      const before = await readSiteStats(tx);
      const names = [await addCompany(tx, [confirmed], { isCanary: true }), await addCompany(tx, [confirmed], { isHidden: true })].map(({ name }) => name);
      expect((await readAll(tx)).filter(({ company }) => names.includes(company))).toEqual([]);
      expect((await readPublicCompanies(tx)).filter(({ name }) => names.includes(name))).toEqual([]);
      expect(await readSiteStats(tx)).toEqual(before);
    }));

  it("lists companies without a change too", () =>
    inTransaction(async (tx) => {
      const { name, url, since } = await addCompany(tx, []);
      expect(await readPublicCompanies(tx)).toContainEqual({ name, slug: name, url, status: "active", followedSince: since });
    }));

  it("counts companies once and noise without the changes that matter", () =>
    inTransaction(async (tx) => {
      const before = await readSiteStats(tx);
      await addCompany(tx, [confirmed, { ...confirmed, isImportant: false }, { state: "ab_flip" }, { state: "candidate" }]);
      await addCompany(tx, [{ ...confirmed, state: "historical", isImportant: false, occurredAt: new Date("2026-05-01T00:00:00Z") }]);
      const after = await readSiteStats(tx);
      expect([after.companies - before.companies, after.noise - before.noise]).toEqual([2, 2]);
    }));

  it("dates the last check by a good run that read a page", () =>
    inTransaction(async (tx) => {
      const at = (time: string) => new Date(`2099-01-01T${time}:00Z`);
      await tx.insert(runs).values([
        { status: "succeeded", fetched: 7, finishedAt: at("10:00") },
        { status: "succeeded", fetched: 0, finishedAt: at("10:30") },
        { status: "failed", fetched: 7, finishedAt: at("11:00") },
      ]);
      expect((await readSiteStats(tx)).lastRunAt).toEqual(at("10:00"));
    }));
});
