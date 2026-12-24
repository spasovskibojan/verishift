import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { neon, Pool } from "@neondatabase/serverless";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle as drizzleHttp } from "drizzle-orm/neon-http";
import { drizzle as drizzlePool } from "drizzle-orm/neon-serverless";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { claimDueSources, type Database, scheduleNextCheck } from "./lease.ts";
import { companies, sources } from "./schema.ts";

// Read from the dev file only, so a URL left in the shell can't point the test at prod.
const envFile = new URL("../.env.local", import.meta.url);
const url = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")).DATABASE_URL_UNPOOLED : undefined;

type NewSource = Partial<typeof sources.$inferInsert>;

describe.skipIf(!url)("claimDueSources on Neon dev", { timeout: 60_000 }, () => {
  const run = `lease-test-${crypto.randomUUID()}`;
  const db = drizzleHttp(neon(url ?? "postgresql://skipped:skipped@localhost/skipped"));
  let pool: Pool;
  let companyId: number;

  // Far in the past, so these rows are always claimed before the real sources.
  const longAgo = (minute: number) => new Date(Date.UTC(2000, 0, 1, 0, minute));

  const addSources = async (rows: NewSource[], database: Database = db) => {
    const added = await database
      .insert(sources)
      .values(
        rows.map((row, index) => {
          const address = `https://${run}.example/${crypto.randomUUID()}`;
          return { companyId, url: address, normalizedUrl: address, kind: "pricing" as const, nextCheckAt: longAgo(index), ...row };
        }),
      )
      .returning({ id: sources.id });
    return added.map(({ id }) => id);
  };

  const removeSources = () => db.delete(sources).where(eq(sources.companyId, companyId));

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    const [company] = await db
      .insert(companies)
      .values({ slug: run, name: run, website: "https://example.com", isHidden: true })
      .returning({ id: companies.id });
    companyId = company!.id;
  }, 60_000);

  beforeEach(removeSources);

  afterAll(async () => {
    await pool.end();
    if (companyId === undefined) return;
    await removeSources();
    await db.delete(companies).where(eq(companies.id, companyId));
  }, 60_000);

  // Exactly as many rows as all claims take together, so no real source is claimed.
  it("gives five parallel claims 20 different sources", async () => {
    const ids = await addSources(Array.from({ length: 20 }, () => ({})));
    const claims = await Promise.all(Array.from({ length: 5 }, () => claimDueSources(db, 4)));
    const claimed = claims.flat().map(({ id }) => id);

    expect(claims.map((claim) => claim.length)).toEqual([4, 4, 4, 4, 4]);
    expect(claimed.sort((a, b) => a - b)).toEqual(ids.sort((a, b) => a - b));
  });

  it("doesn't wait for a claim that is still open", async () => {
    const ids = await addSources(Array.from({ length: 8 }, () => ({})));
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const first = await claimDueSources(drizzlePool(client), 4);
      const second = await Promise.race([
        claimDueSources(db, 4),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The second claim waited")), 5_000)),
      ]);

      expect(first.map(({ id }) => id).sort((a, b) => a - b)).toEqual(ids.slice(0, 4));
      expect(second.map(({ id }) => id).sort((a, b) => a - b)).toEqual(ids.slice(4));
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  // These claim every due source, so the transaction is always rolled back.
  const claimAllAndRollBack = async (rows: NewSource[]) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const tx = drizzlePool(client);
      const ids = await addSources(rows, tx);
      const claimed = new Set((await claimDueSources(tx, 10_000)).map(({ id }) => id));
      return ids.map((id) => claimed.has(id));
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  };

  const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000);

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
    expect(await claimAllAndRollBack([row])).toEqual([expected]);
  });

  it("returns what a check needs", async () => {
    const [id] = await addSources([{ etag: '"abc"', lastModified: "Tue, 22 Dec 2026 10:00:00 GMT" }]);
    expect(await claimDueSources(db, 1)).toEqual([
      {
        id,
        url: expect.stringContaining(run),
        etag: '"abc"',
        lastModified: "Tue, 22 Dec 2026 10:00:00 GMT",
        baselineSnapshotId: null,
      },
    ]);
  });

  it("schedules the next check in 6 hours and frees the sources", async () => {
    const ids = await addSources([{ leaseUntil: inMinutes(5) }, { leaseUntil: inMinutes(5) }]);
    await scheduleNextCheck(db, ids);

    const rows = await db
      .select({
        lease: sources.leaseUntil,
        minutes: sql<number>`round(extract(epoch FROM ${sources.nextCheckAt} - now()) / 60)::int`,
      })
      .from(sources)
      .where(inArray(sources.id, ids));
    expect(rows).toEqual([
      { lease: null, minutes: 360 },
      { lease: null, minutes: 360 },
    ]);
  });
});
