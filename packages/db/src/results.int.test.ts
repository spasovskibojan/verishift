import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { saveFailures, saveUnchanged } from "./results.ts";
import { finishRun, startRun } from "./runs.ts";
import { changes, runs, snapshots, sources } from "./schema.ts";
import { hasRawPage, saveVersion } from "./snapshots.ts";
import { devUrl, TestCompany } from "./testing/dev-database.ts";

describe.skipIf(!devUrl)("saving results on Neon dev", { timeout: 60_000 }, () => {
  const company = new TestCompany();
  const { db } = company;

  beforeAll(() => company.create(), 60_000);
  beforeEach(() => company.removeSources());
  afterAll(() => company.remove(), 60_000);

  const addSource = async (row = {}) => (await company.addSources([{ leaseUntil: new Date(Date.now() + 300_000), ...row }]))[0]!;
  const version = (sourceId: number, contentHash: string, rawKey: string | null = `raw/${contentHash}`) => ({
    sourceId,
    canonVersion: 1,
    contentHash,
    blocks: [{ heading: "Pro", text: contentHash }],
    blockHashes: [contentHash],
    rawKey,
    etag: `"${contentHash}"`,
    lastModified: null,
  });
  const readSource = async (id: number) => {
    const [source] = await db
      .select({
        status: sources.status,
        reason: sources.statusReason,
        failCount: sources.failCount,
        etag: sources.etag,
        lease: sources.leaseUntil,
        baseline: sql<string | null>`(SELECT content_hash FROM snapshots WHERE snapshots.id = ${sources.baselineSnapshotId})`,
        minutes: sql<number>`round(extract(epoch FROM ${sources.nextCheckAt} - now()) / 60)::int`,
      })
      .from(sources)
      .where(eq(sources.id, id));
    return source!;
  };
  const readVersions = async (sourceId: number) => {
    const rows = await db
      .select({ hash: snapshots.contentHash, blocks: snapshots.blocks, rawKey: snapshots.rawKey })
      .from(snapshots)
      .where(eq(snapshots.sourceId, sourceId))
      .orderBy(snapshots.id);
    return rows;
  };

  it("makes the first version the baseline and keeps it when a new one arrives", async () => {
    const id = await addSource({ failCount: 2, statusReason: "timeout" });
    await saveVersion(db, version(id, "a"));
    const first = { status: "active", reason: null, failCount: 0, etag: '"a"', lease: null, baseline: "a", minutes: 360 };
    expect(await readSource(id)).toEqual(first);

    await saveVersion(db, version(id, "b"));
    expect(await readSource(id)).toEqual(first);
  });

  it("saves a repeated call only once", async () => {
    const id = await addSource();
    await saveVersion(db, version(id, "a"));
    await saveVersion(db, version(id, "a", "raw/second-try"));
    expect(await readVersions(id)).toEqual([{ hash: "a", blocks: [{ heading: "Pro", text: "a" }], rawKey: "raw/a" }]);
  });

  it("keeps every text, but only the baseline's and the latest two pages", async () => {
    const id = await addSource();
    const deleted = [];
    for (const hash of ["a", "b", "c", "d"]) deleted.push(await saveVersion(db, version(id, hash)));

    expect(deleted).toEqual([[], [], [], ["raw/b"]]);
    const versions = await readVersions(id);
    expect(versions.map(({ rawKey }) => rawKey)).toEqual(["raw/a", null, "raw/c", "raw/d"]);
    expect(versions.map(({ blocks }) => blocks[0]?.text)).toEqual(["a", "b", "c", "d"]);
  });

  it("stores the page again when a version comes back after its page was deleted", async () => {
    const id = await addSource();
    for (const hash of ["a", "b", "c", "d"]) await saveVersion(db, version(id, hash));
    expect(await hasRawPage(db, version(id, "b"))).toBe(false);
    expect(await hasRawPage(db, version(id, "c"))).toBe(true);
    expect(await hasRawPage(db, version(id, "new"))).toBe(false);

    expect(await saveVersion(db, version(id, "b", "raw/b2"))).toEqual(["raw/c"]);
    expect((await readVersions(id)).map(({ rawKey }) => rawKey)).toEqual(["raw/a", "raw/b2", null, "raw/d"]);
  });

  it("leaves the pages of other sources alone", async () => {
    const [one, two] = [await addSource(), await addSource()];
    for (const hash of ["a", "b", "c"]) await saveVersion(db, version(one, hash));
    for (const hash of ["d", "e", "f", "g"]) await saveVersion(db, version(two, hash));
    expect((await readVersions(one)).map(({ rawKey }) => rawKey)).toEqual(["raw/a", "raw/b", "raw/c"]);
  });

  it("never deletes the page of an open candidate", async () => {
    const id = await addSource();
    for (const hash of ["a", "b"]) await saveVersion(db, version(id, hash));
    const rows = await db.select({ id: snapshots.id }).from(snapshots).where(eq(snapshots.sourceId, id)).orderBy(snapshots.id);
    await db.insert(changes).values({ sourceId: id, prevSnapshotId: rows[0]!.id, newSnapshotId: rows[1]!.id, changedBlocks: [] });
    for (const hash of ["c", "d"]) expect(await saveVersion(db, version(id, hash))).toEqual([]);
  });

  it("saves unchanged sources together, each with its own validators", async () => {
    const [one, two] = [await addSource(), await addSource()];
    for (const id of [one, two]) await saveVersion(db, version(id, "a"));
    await saveFailures(db, [{ id: one, reason: "timeout" }]);
    await db.update(snapshots).set({ lastSeenAt: new Date(0) }).where(eq(snapshots.sourceId, one));

    await saveUnchanged(db, [
      { id: one, etag: '"new"', lastModified: null },
      { id: two, etag: null, lastModified: null },
    ]);
    const good = { status: "active", reason: null, failCount: 0, lease: null, baseline: "a", minutes: 360 };
    expect(await readSource(one)).toEqual({ ...good, etag: '"new"' });
    expect(await readSource(two)).toEqual({ ...good, etag: null });
    const [seen] = await db.select({ at: snapshots.lastSeenAt }).from(snapshots).where(eq(snapshots.sourceId, one));
    expect(seen!.at.getTime()).toBeGreaterThan(0);
  });

  it("moves failed sources to the back of the queue and keeps their baseline", async () => {
    const id = await addSource({ failCount: 1 });
    await saveVersion(db, version(id, "a"));
    await db.update(sources).set({ nextCheckAt: new Date(0), leaseUntil: new Date() }).where(eq(sources.id, id));
    await saveFailures(db, [{ id, reason: "http_500" }]);
    await saveFailures(db, [{ id, reason: "it's \"quoted\"" }]);
    expect(await readSource(id)).toEqual({
      status: "active", reason: "it's \"quoted\"", failCount: 2, etag: '"a"', lease: null, baseline: "a", minutes: 360,
    });
  });

  it("closes a run, and one that never finished", async () => {
    const [stuck] = await db.insert(runs).values({ startedAt: new Date(Date.now() - 16 * 60_000) }).returning({ id: runs.id });
    const id = await startRun(db);
    try {
      await finishRun(db, id, "succeeded", { claimed: 8, fetched: 7, changed: 1, failed: 1, subrequests: 30, error: null });
      const read = async (runId: number) => (await db.select().from(runs).where(eq(runs.id, runId)))[0];
      expect(await read(stuck!.id)).toMatchObject({ status: "failed", error: "Did not finish within 15 minutes" });
      expect(await read(id)).toMatchObject({ status: "succeeded", claimed: 8, failed: 1, subrequests: 30, finishedAt: expect.any(Date) });
    } finally {
      for (const runId of [stuck!.id, id]) await db.delete(runs).where(eq(runs.id, runId));
    }
  });
});
