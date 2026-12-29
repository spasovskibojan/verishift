import { Pool } from "@neondatabase/serverless";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-serverless";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { claimDueSources, type Database } from "./lease.ts";
import { changes, sources } from "./schema.ts";
import { saveVersion } from "./snapshots.ts";
import { devUrl, type NewSource, TestCompany } from "./testing/dev-database.ts";

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b);

describe.skipIf(!devUrl)("claimDueSources on Neon dev", { timeout: 60_000 }, () => {
  const company = new TestCompany();
  const { db } = company;
  let pool: Pool;

  beforeAll(async () => {
    pool = new Pool({ connectionString: devUrl });
    await company.create();
  }, 60_000);
  beforeEach(() => company.removeSources());
  afterAll(async () => {
    await pool.end();
    await company.remove();
  }, 60_000);

  // Rechecks from the year 2000 go before every real page, and there are exactly as many as all claims take.
  const firstInLine = (count: number): NewSource[] => Array.from({ length: count }, () => ({ candidateStreak: 1 }));

  it("gives five parallel claims 20 different sources", async () => {
    const ids = await company.addSources(firstInLine(20));
    const claims = await Promise.all(Array.from({ length: 5 }, () => claimDueSources(db, 4)));

    expect(claims.map((claim) => claim.length)).toEqual([4, 4, 4, 4, 4]);
    expect(sorted(claims.flat().map(({ id }) => id))).toEqual(sorted(ids));
  });

  it("doesn't wait for a claim that is still open", async () => {
    const ids = await company.addSources(firstInLine(8));
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const first = await claimDueSources(drizzle(client), 4);
      const second = await Promise.race([
        claimDueSources(db, 4),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The second claim waited")), 5_000)),
      ]);

      expect(sorted(first.map(({ id }) => id))).toEqual(ids.slice(0, 4));
      expect(sorted(second.map(({ id }) => id))).toEqual(ids.slice(4));
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  // Reserves all other sources, so only those of this test can be claimed. Everything is rolled back at the end.
  // The lock keeps the test files that run at the same time from adding a source in between.
  const alone = async <T>(run: (tx: Database) => Promise<T>): Promise<T> => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("LOCK TABLE sources IN EXCLUSIVE MODE");
      await client.query("UPDATE sources SET lease_until = now() + interval '1 hour' WHERE position($1 in url) = 0", [company.name]);
      return await run(drizzle(client));
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  };

  const isClaimed = (row: NewSource) =>
    alone(async (tx) => {
      await company.addSources([row], tx);
      return (await claimDueSources(tx)).length === 1;
    });

  it.each<[string, boolean, NewSource]>([
    ["a due source", true, {}],
    ["a source due in 4 minutes", true, { nextCheckAt: inMinutes(4) }],
    ["a source due in 10 minutes", false, { nextCheckAt: inMinutes(10) }],
    ["a source another run has reserved", false, { leaseUntil: inMinutes(5) }],
    ["a source whose reservation ran out", true, { leaseUntil: inMinutes(-5) }],
    ["a dead source", false, { status: "dead" }],
    ["a blocked source, once it is due again", true, { status: "blocked" }],
    ["a changelog", false, { kind: "changelog" }],
  ])("%s: claimed = %s", async (_name, expected, row) => {
    expect(await isClaimed(row)).toBe(expected);
  });

  it("returns a new source without a baseline", async () => {
    const [id] = await company.addSources([{ failCount: 2 }]);
    expect(await alone((tx) => claimDueSources(tx, 1))).toEqual([
      {
        id,
        url: expect.stringContaining(company.name),
        lease: expect.any(String),
        etag: null,
        lastModified: null,
        baseline: null,
        candidate: null,
        candidateStreak: 0,
        failCount: 2,
        isRobotsCheckDue: true,
      },
    ]);
  });

  it("takes a recheck before pages that have waited longer", async () => {
    const ids = await company.addSources([{}, {}, { candidateStreak: 1 }]);
    const [first, others] = await alone(async (tx) => [await claimDueSources(tx, 1), await claimDueSources(tx, 2)] as const);
    expect(first.map(({ id }) => id)).toEqual([ids[2]]);
    expect(sorted(others.map(({ id }) => id))).toEqual(ids.slice(0, 2));
  });

  it("asks for robots.txt again after a week", async () => {
    const hoursAgo = [null, 167, 169];
    await company.addSources(hoursAgo.map((hours) => ({ robotsCheckedAt: hours === null ? null : inMinutes(-hours * 60) })));
    const claimed = await alone((tx) => claimDueSources(tx, 3));
    expect(claimed.sort((a, b) => a.id - b.id).map(({ isRobotsCheckDue }) => isRobotsCheckDue)).toEqual([true, false, true]);
  });

  it("returns the baseline and the open candidate", async () => {
    const lease = inMinutes(10);
    const [id] = await company.addSources([{ leaseUntil: lease }]);
    const version = {
      sourceId: id!, lease: lease.toISOString(), outcome: "baseline" as const, candidateStreak: 0, changedBlocks: [],
      canonVersion: 3, contentHash: "a", blocks: [], blockHashes: ["x", "y"], rawKey: "raw/a",
    };
    await saveVersion(db, { ...version, etag: '"a"', lastModified: "Tue, 22 Dec 2026 10:00:00 GMT" });
    const claimAgain = () =>
      alone(async (tx) => {
        await tx.update(sources).set({ nextCheckAt: inMinutes(0) }).where(eq(sources.id, id!));
        return (await claimDueSources(tx, 1))[0];
      });

    expect(await claimAgain()).toMatchObject({
      id,
      etag: '"a"',
      lastModified: "Tue, 22 Dec 2026 10:00:00 GMT",
      baseline: { id: expect.any(Number), contentHash: "a", canonVersion: 3, rawKey: "raw/a", blockHashes: ["x", "y"] },
      candidate: null,
    });

    const { rows } = await db.execute<{ id: string }>(`SELECT id FROM snapshots WHERE source_id = ${id}`);
    const snapshotId = Number(rows[0]!.id);
    await db.insert(changes).values({ sourceId: id!, prevSnapshotId: snapshotId, newSnapshotId: snapshotId, changedBlocks: [] });
    expect(await claimAgain()).toMatchObject({ candidate: { contentHash: "a", canonVersion: 3 } });
    for (const state of ["confirmed", "ab_flip", "historical"] as const) {
      await db.update(changes).set({ state }).where(eq(changes.sourceId, id!));
      expect(await claimAgain()).toMatchObject({ candidate: null });
    }
  });
});
