import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { saveFailures, saveRobotsChecks, saveUnchanged } from "./results.ts";
import { finishRun, startRun } from "./runs.ts";
import { alerts, changes, runs, snapshots, sources } from "./schema.ts";
import { hasRawPage, type NewVersion, replaceBaseline, saveUnstable, saveVersion } from "./snapshots.ts";
import { devUrl, TestCompany } from "./testing/dev-database.ts";

describe.skipIf(!devUrl)("saving results on Neon dev", { timeout: 60_000 }, () => {
  const company = new TestCompany();
  const { db } = company;

  beforeAll(() => company.create(), 60_000);
  beforeEach(() => company.removeSources());
  afterAll(() => company.remove(), 60_000);

  const addSource = async (row = {}) => (await company.addSources([{ leaseUntil: new Date(Date.now() + 300_000), ...row }]))[0]!;
  const version = (sourceId: number, contentHash: string) => ({
    sourceId,
    canonVersion: 1,
    contentHash,
    blocks: [{ heading: "Pro", text: contentHash }],
    blockHashes: [contentHash],
    rawKey: `raw/${contentHash}`,
    etag: `"${contentHash}"`,
    lastModified: null,
  });
  const reserve = async (id: number) => {
    const leaseUntil = new Date(Date.now() + 300_000);
    await db.update(sources).set({ leaseUntil }).where(eq(sources.id, id));
    return leaseUntil.toISOString();
  };
  const newVersion = (sourceId: number, contentHash: string, lease: string, fields: Partial<NewVersion> = {}): NewVersion => ({
    ...version(sourceId, contentHash),
    lease,
    outcome: "candidate",
    candidateStreak: 1,
    changedBlocks: [`changed-${contentHash}`],
    ...fields,
  });
  const save = async (id: number, contentHash: string, fields: Partial<NewVersion> = {}) => {
    const { isSaved, staleKeys } = await saveVersion(db, newVersion(id, contentHash, await reserve(id), fields));
    expect(isSaved).toBe(true);
    return staleKeys;
  };
  const saveBaseline = (id: number, contentHash: string) =>
    save(id, contentHash, { outcome: "baseline", candidateStreak: 0, changedBlocks: [] });

  const readSource = async (id: number) => {
    const [source] = await db
      .select({
        status: sources.status,
        reason: sources.statusReason,
        failCount: sources.failCount,
        streak: sources.candidateStreak,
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

  const failure = { failCount: 1, status: null, waitSeconds: 6 * 3600 };

  const readChanges = (sourceId: number) =>
    db
      .select({
        state: changes.state,
        before: sql<string>`(SELECT content_hash FROM snapshots WHERE snapshots.id = ${changes.prevSnapshotId})`,
        after: sql<string>`(SELECT content_hash FROM snapshots WHERE snapshots.id = ${changes.newSnapshotId})`,
        blocks: changes.changedBlocks,
      })
      .from(changes)
      .where(eq(changes.sourceId, sourceId))
      .orderBy(changes.id);

  it("makes the first version the baseline and keeps it when a new one arrives", async () => {
    const id = await addSource({ failCount: 2, statusReason: "timeout" });
    await saveBaseline(id, "a");
    const first = { status: "active", reason: null, failCount: 0, streak: 0, etag: '"a"', lease: null, baseline: "a", minutes: 360 };
    expect(await readSource(id)).toEqual(first);
    expect(await readChanges(id)).toEqual([]);

    await save(id, "b");
    expect(await readSource(id)).toEqual({ ...first, streak: 1, minutes: 30 });
    expect(await readChanges(id)).toEqual([{ state: "candidate", before: "a", after: "b", blocks: ["changed-b"] }]);
  });

  it("saves a repeated call only once", async () => {
    const id = await addSource();
    const lease = await reserve(id);
    const first = newVersion(id, "a", lease, { outcome: "baseline" });
    expect(await saveVersion(db, first)).toEqual({ isSaved: true, staleKeys: [] });
    expect(await saveVersion(db, { ...first, rawKey: "raw/second-try" })).toEqual({ isSaved: false, staleKeys: [] });
    expect(await readVersions(id)).toEqual([{ hash: "a", blocks: [{ heading: "Pro", text: "a" }], rawKey: "raw/a" }]);
  });

  it("keeps every text, but only the baseline's and the latest two pages", async () => {
    const id = await addSource();
    const deleted = [await saveBaseline(id, "a")];
    for (const hash of ["b", "c", "d"]) deleted.push(await save(id, hash));

    expect(deleted).toEqual([[], [], [], ["raw/b"]]);
    const versions = await readVersions(id);
    expect(versions.map(({ rawKey }) => rawKey)).toEqual(["raw/a", null, "raw/c", "raw/d"]);
    expect(versions.map(({ blocks }) => blocks[0]?.text)).toEqual(["a", "b", "c", "d"]);
  });

  it("stores the page again when a version comes back after its page was deleted", async () => {
    const id = await addSource();
    await saveBaseline(id, "a");
    for (const hash of ["b", "c", "d"]) await save(id, hash);
    expect(await hasRawPage(db, version(id, "b"))).toBe(false);
    expect(await hasRawPage(db, version(id, "c"))).toBe(true);
    expect(await hasRawPage(db, version(id, "new"))).toBe(false);

    expect(await save(id, "b", { rawKey: "raw/b2" })).toEqual(["raw/c"]);
    expect((await readVersions(id)).map(({ rawKey }) => rawKey)).toEqual(["raw/a", "raw/b2", null, "raw/d"]);
  });

  it("leaves the pages of other sources alone", async () => {
    const [one, two] = [await addSource(), await addSource()];
    for (const [id, first, ...others] of [[one, "a", "b", "c"], [two, "d", "e", "f", "g"]] as const) {
      await saveBaseline(id, first);
      for (const hash of others) await save(id, hash);
    }
    expect((await readVersions(one)).map(({ rawKey }) => rawKey)).toEqual(["raw/a", "raw/b", "raw/c"]);
  });

  it("never deletes the page of an open candidate", async () => {
    const id = await addSource();
    await saveBaseline(id, "a");
    for (const hash of ["b", "c"]) await save(id, hash);
    await db.update(snapshots).set({ lastSeenAt: new Date(0) }).where(eq(snapshots.contentHash, "c"));
    await db.insert(snapshots).values([version(id, "d"), version(id, "e")].map((row) => ({ ...row, origin: "live" as const, httpStatus: 200 })));
    await saveVersion(db, newVersion(id, "f", new Date(0).toISOString()));

    expect(Object.fromEntries((await readVersions(id)).map(({ hash, rawKey }) => [hash, rawKey]))).toMatchObject({ b: null, c: "raw/c" });
  });

  it("moves the baseline when the same change is seen again", async () => {
    const id = await addSource();
    await saveBaseline(id, "a");
    await save(id, "b");
    await save(id, "b", { outcome: "confirmed", candidateStreak: 0, etag: '"b2"' });

    expect(await readSource(id)).toMatchObject({ baseline: "b", etag: '"b2"', streak: 0, minutes: 360, status: "active" });
    expect(await readChanges(id)).toEqual([{ state: "confirmed", before: "a", after: "b", blocks: ["changed-b"] }]);
    expect(await readVersions(id)).toHaveLength(2);
  });

  it("dates a change only when it is confirmed: when it was seen twice, and when the old version was last there", async () => {
    const id = await addSource();
    await saveBaseline(id, "a");
    const lastSeenAt = new Date("2026-12-24T10:00:00Z");
    await db.update(snapshots).set({ lastSeenAt }).where(eq(snapshots.sourceId, id));
    await save(id, "b");
    const readDates = () =>
      db.select({ state: changes.state, confirmedAt: changes.confirmedAt, previousSeenAt: changes.previousSeenAt }).from(changes).where(eq(changes.sourceId, id)).orderBy(changes.id);
    expect(await readDates()).toEqual([{ state: "candidate", confirmedAt: null, previousSeenAt: null }]);

    await save(id, "c", { candidateStreak: 2 });
    await save(id, "c", { outcome: "confirmed", candidateStreak: 0 });
    const [noise, confirmed] = await readDates();
    expect(noise).toEqual({ state: "ab_flip", confirmedAt: null, previousSeenAt: null });
    expect(confirmed).toEqual({ state: "confirmed", confirmedAt: expect.any(Date), previousSeenAt: lastSeenAt });
    expect(Math.abs(Date.now() - confirmed!.confirmedAt!.getTime())).toBeLessThan(5 * 60_000);
  });

  it("saves an imported change only once, but any number of live ones", async () => {
    const id = await addSource();
    await saveBaseline(id, "a");
    const [snapshot] = await db.select({ id: snapshots.id }).from(snapshots).where(eq(snapshots.sourceId, id));
    const change = { sourceId: id, prevSnapshotId: snapshot!.id, newSnapshotId: snapshot!.id, changedBlocks: [], state: "historical" as const };
    const imported = { ...change, occurredAt: new Date("2026-05-01T00:00:00Z") };
    for (const _ of [1, 2]) await db.insert(changes).values([change, imported]).onConflictDoNothing();
    expect(await readChanges(id)).toHaveLength(3);
  });

  it("closes a candidate as noise when the page shows its baseline again", async () => {
    const [id, other] = [await addSource(), await addSource()];
    for (const source of [id, other]) {
      await saveBaseline(source, "a");
      await save(source, "b");
    }
    await saveUnchanged(db, [{ id, lease: await reserve(id), etag: '"a"', lastModified: null }]);

    expect(await readSource(id)).toMatchObject({ baseline: "a", streak: 0, minutes: 360 });
    expect(await readChanges(id)).toMatchObject([{ state: "ab_flip" }]);
    expect(await readVersions(id)).toHaveLength(2);
    expect(await readChanges(other)).toMatchObject([{ state: "candidate" }]);
  });

  it("replaces a candidate that was not seen again", async () => {
    const id = await addSource();
    await saveBaseline(id, "a");
    await save(id, "b");
    await save(id, "c", { candidateStreak: 2 });

    expect(await readSource(id)).toMatchObject({ baseline: "a", etag: '"a"', streak: 2, minutes: 30 });
    expect(await readChanges(id)).toMatchObject([
      { state: "ab_flip", after: "b" },
      { state: "candidate", before: "a", after: "c" },
    ]);
  });

  it("leaves an unstable page alone for a week, until a change is confirmed", async () => {
    const id = await addSource();
    await saveBaseline(id, "a");
    await save(id, "b", { candidateStreak: 2 });
    await saveUnstable(db, { id, lease: await reserve(id) });
    const unstable = { status: "unstable", reason: "changes_on_every_check", baseline: "a" };
    expect(await readSource(id)).toMatchObject({ ...unstable, streak: 0, lease: null, minutes: 7 * 24 * 60 });
    expect(await readChanges(id)).toMatchObject([{ state: "ab_flip" }]);

    await save(id, "c");
    expect(await readSource(id)).toMatchObject({ ...unstable, streak: 1, minutes: 30 });
    await save(id, "c", { outcome: "confirmed", candidateStreak: 0 });
    expect(await readSource(id)).toMatchObject({ status: "active", reason: null, baseline: "c" });
  });

  it("writes nothing for a check that lost its reservation", async () => {
    const id = await addSource();
    await saveBaseline(id, "a");
    await save(id, "b");
    const old = await reserve(id);
    await db.update(sources).set({ leaseUntil: new Date(Date.now() + 400_000) }).where(eq(sources.id, id));
    const before = [await readSource(id), await readChanges(id), await readVersions(id)];

    expect((await saveVersion(db, newVersion(id, "c", old))).isSaved).toBe(false);
    expect((await saveVersion(db, newVersion(id, "b", old, { outcome: "confirmed" }))).isSaved).toBe(false);
    await saveUnstable(db, { id, lease: old });
    await saveUnchanged(db, [{ id, lease: old, etag: null, lastModified: null }]);
    await saveFailures(db, [{ ...failure, id, lease: old, reason: "timeout" }]);
    expect([await readSource(id), await readChanges(id), await readVersions(id)]).toEqual(before);
  });

  it("saves unchanged sources together, each with its own validators", async () => {
    const [one, two] = [await addSource(), await addSource()];
    for (const id of [one, two]) await saveBaseline(id, "a");
    await saveFailures(db, [{ ...failure, id: one, lease: await reserve(one), reason: "timeout" }]);
    await db.update(snapshots).set({ lastSeenAt: new Date(0) }).where(eq(snapshots.sourceId, one));

    await saveUnchanged(db, [
      { id: one, lease: await reserve(one), etag: '"new"', lastModified: null },
      { id: two, lease: await reserve(two), etag: null, lastModified: null },
    ]);
    const good = { status: "active", reason: null, failCount: 0, streak: 0, lease: null, baseline: "a", minutes: 360 };
    expect(await readSource(one)).toEqual({ ...good, etag: '"new"' });
    expect(await readSource(two)).toEqual({ ...good, etag: null });
    const [seen] = await db.select({ at: snapshots.lastSeenAt }).from(snapshots).where(eq(snapshots.sourceId, one));
    expect(seen!.at.getTime()).toBeGreaterThan(0);
  });

  it("moves failed sources to the back of the queue and keeps their baseline", async () => {
    const id = await addSource();
    await saveBaseline(id, "a");
    await saveFailures(db, [{ ...failure, id, lease: await reserve(id), reason: "it's \"quoted\"", failCount: 2, waitSeconds: 86_400 }]);
    expect(await readSource(id)).toEqual({
      status: "active", reason: "it's \"quoted\"", failCount: 2, streak: 0, etag: '"a"', lease: null, baseline: "a", minutes: 1440,
    });
  });

  it("gives each failed page its own status, and a good answer makes it active again", async () => {
    const ids = await company.addSources(Array.from({ length: 3 }, () => ({ status: "unstable" as const, leaseUntil: new Date(Date.now() + 300_000) })));
    const statuses = [null, "blocked", "dead"] as const;
    const failures = await Promise.all(
      ids.map(async (id, i) => ({ ...failure, id, lease: await reserve(id), reason: "http_403", status: statuses[i]!, failCount: i })),
    );
    await saveFailures(db, failures);
    const saved = await Promise.all(ids.map(readSource));
    expect(saved.map(({ status, failCount }) => [status, failCount])).toEqual([["unstable", 0], ["blocked", 1], ["dead", 2]]);

    await saveBaseline(ids[1]!, "a");
    expect(await readSource(ids[1]!)).toMatchObject({ status: "active", reason: null, failCount: 0 });
    for (const goodAnswer of [() => save(ids[1]!, "b"), async () => saveUnchanged(db, [{ id: ids[1]!, lease: await reserve(ids[1]!), etag: null, lastModified: null }])]) {
      await saveFailures(db, [{ ...failure, id: ids[1]!, lease: await reserve(ids[1]!), reason: "http_429", status: "blocked" }]);
      await goodAnswer();
      expect(await readSource(ids[1]!)).toMatchObject({ status: "active", reason: null, failCount: 0 });
    }
  });

  it("doesn't mark a page as failed when it was saved and only the answer got lost", async () => {
    const id = await addSource();
    const lease = await reserve(id);
    await saveVersion(db, newVersion(id, "a", lease, { outcome: "baseline" }));
    await saveFailures(db, [{ ...failure, id, lease, reason: "crashed" }]);
    expect(await readSource(id)).toMatchObject({ reason: null, baseline: "a" });
  });

  it("swaps a baseline for a newer cleaner version, with its dates and its stored page", async () => {
    const id = await addSource();
    await saveBaseline(id, "a");
    const seen = new Date("2026-12-01T10:00:00Z");
    await db.update(snapshots).set({ fetchedAt: seen, lastSeenAt: seen }).where(eq(snapshots.sourceId, id));
    const [old] = await db.select({ id: snapshots.id }).from(snapshots).where(eq(snapshots.sourceId, id));
    const recleaned = {
      sourceId: id, oldBaselineId: old!.id, canonVersion: 2, contentHash: "a2", blocks: [{ heading: "Pro", text: "a2" }], blockHashes: ["a2"],
    };
    // Twice, because Cloudflare may repeat a call.
    await replaceBaseline(db, recleaned);
    await replaceBaseline(db, recleaned);

    expect(await readSource(id)).toMatchObject({ baseline: "a2", etag: '"a"' });
    expect(await readVersions(id)).toEqual([
      { hash: "a", blocks: [{ heading: "Pro", text: "a" }], rawKey: null },
      { hash: "a2", blocks: [{ heading: "Pro", text: "a2" }], rawKey: "raw/a" },
    ]);
    const [saved] = await db.select().from(snapshots).where(eq(snapshots.contentHash, "a2"));
    expect(saved).toMatchObject({ fetchedAt: seen, lastSeenAt: seen, canonVersion: 2, origin: "live", httpStatus: 200 });

    for (const hash of ["b", "c", "d"]) expect(await save(id, hash)).not.toContain("raw/a");
  });

  it("keeps the last date of a baseline when an import already saved the same version", async () => {
    const id = await addSource();
    await saveBaseline(id, "a");
    const [old] = await db.select().from(snapshots).where(eq(snapshots.sourceId, id));
    const archived = new Date("2026-06-01T00:00:00Z");
    const { sourceId, blocks, blockHashes } = version(id, "a2");
    const recleaned = { sourceId, canonVersion: 2, contentHash: "a2", blocks, blockHashes };
    await db.insert(snapshots).values({ ...recleaned, origin: "commoncrawl", httpStatus: 200, fetchedAt: archived, lastSeenAt: archived });
    await replaceBaseline(db, { ...recleaned, oldBaselineId: old!.id });

    const [saved] = await db.select().from(snapshots).where(eq(snapshots.contentHash, "a2"));
    expect(saved).toMatchObject({ fetchedAt: archived, lastSeenAt: old!.lastSeenAt, rawKey: "raw/a" });
  });

  it("swaps a baseline back when the old cleaner is deployed again", async () => {
    const id = await addSource();
    await saveBaseline(id, "a");
    const swap = async (canonVersion: number, contentHash: string) => {
      const [source] = await db.select({ baseline: sources.baselineSnapshotId }).from(sources).where(eq(sources.id, id));
      await replaceBaseline(db, { ...version(id, contentHash), canonVersion, oldBaselineId: source!.baseline! });
    };
    await swap(2, "a2");
    await swap(1, "a");

    expect(await readSource(id)).toMatchObject({ baseline: "a" });
    expect((await readVersions(id)).map(({ rawKey }) => rawKey)).toEqual(["raw/a", null]);
  });

  it("remembers when robots.txt was read", async () => {
    const [one, two] = [await addSource(), await addSource()];
    await saveRobotsChecks(db, []);
    await saveRobotsChecks(db, [one]);
    const read = async (id: number) => (await db.select({ at: sources.robotsCheckedAt }).from(sources).where(eq(sources.id, id)))[0]!.at;
    expect([await read(one), await read(two)]).toEqual([expect.any(Date), null]);
  });

  it("closes a run, and one that never finished", async () => {
    const [stuck] = await db.insert(runs).values({ startedAt: new Date(Date.now() - 16 * 60_000) }).returning({ id: runs.id });
    const id = await startRun(db);
    try {
      await finishRun(db, id, "succeeded", { claimed: 8, fetched: 7, changed: 1, confirmed: 2, noise: 3, failed: 1, subrequests: 30, error: null });
      const read = async (runId: number) => (await db.select().from(runs).where(eq(runs.id, runId)))[0];
      expect(await read(stuck!.id)).toMatchObject({ status: "failed", error: "Did not finish within 15 minutes" });
      expect(await read(id)).toMatchObject({ status: "succeeded", claimed: 8, confirmed: 2, noise: 3, failed: 1, subrequests: 30, finishedAt: expect.any(Date) });
    } finally {
      await db.delete(alerts).where(eq(alerts.detail, `${stuck!.id}: Did not finish within 15 minutes`));
      for (const runId of [stuck!.id, id]) await db.delete(runs).where(eq(runs.id, runId));
    }
  });

  it("alerts about failed runs at most once a day", async () => {
    const today = sql`${alerts.dedupeKey} = 'run_failed:' || to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
    await db.delete(alerts).where(today);
    const summary = { claimed: 0, fetched: 0, changed: 0, confirmed: 0, noise: 0, failed: 0, subrequests: 0, error: null };
    const [stuck] = await db.insert(runs).values({ startedAt: new Date(Date.now() - 16 * 60_000) }).returning({ id: runs.id });
    const ids = [stuck!.id, await startRun(db), await startRun(db)];
    try {
      expect(await db.select({ kind: alerts.kind, detail: alerts.detail }).from(alerts).where(today)).toEqual([{ kind: "run_failed", detail: `${stuck!.id}: Did not finish within 15 minutes` }]);
      await db.delete(alerts).where(today);
      await finishRun(db, ids[1]!, "succeeded", summary);
      expect(await db.select().from(alerts).where(today)).toEqual([]);
      for (const id of ids.slice(1)) await finishRun(db, id, "failed", { ...summary, error: `Source ${id} crashed` });
      expect(await db.select({ detail: alerts.detail }).from(alerts).where(today)).toEqual([{ detail: `${ids[1]}: Source ${ids[1]} crashed` }]);
    } finally {
      await db.delete(alerts).where(today);
      await db.delete(runs).where(inArray(runs.id, ids));
    }
  });
});
