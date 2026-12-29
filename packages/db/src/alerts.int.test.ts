import { Pool } from "@neondatabase/serverless";
import { eq, inArray, like, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-serverless";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hasStuckAlerts, markAlertSent, reserveAlerts, saveAlertError, saveJudgments } from "./alerts.ts";
import { findDueDigest, readWeek, saveDigest } from "./digest.ts";
import { type FailedSource, saveFailures } from "./results.ts";
import { alerts, changes, runs, snapshots, sources } from "./schema.ts";
import { type NewVersion, saveUnstable, saveVersion } from "./snapshots.ts";
import { devUrl, TestCompany } from "./testing/dev-database.ts";

describe.skipIf(!devUrl)("alerts on Neon dev", { timeout: 60_000 }, () => {
  const company = new TestCompany();
  const { db } = company;
  // More than the dev database can hold, so the alerts of a test are always among the reserved ones.
  const ALL = 10_000;

  beforeAll(() => company.create(), 60_000);
  beforeEach(() => company.removeSources());
  afterAll(() => company.remove(), 60_000);

  // Reserved, so the tests that claim pages at the same time don't get these.
  const addSource = async (row = {}) => (await company.addSources([{ leaseUntil: new Date(Date.now() + 300_000), ...row }]))[0]!;
  const reserveSource = async (id: number) => {
    const leaseUntil = new Date(Date.now() + 300_000);
    await db.update(sources).set({ leaseUntil }).where(eq(sources.id, id));
    return leaseUntil.toISOString();
  };
  const save = async (sourceId: number, contentHash: string, outcome: NewVersion["outcome"], lease?: string) =>
    saveVersion(db, {
      sourceId, contentHash, outcome, canonVersion: 1, lease: lease ?? (await reserveSource(sourceId)), candidateStreak: 0, changedBlocks: [],
      blocks: [{ heading: "Pro", text: contentHash }], blockHashes: [contentHash], rawKey: null, etag: null, lastModified: null,
    });
  const confirmChange = async (id: number, before: string, after: string) => {
    await save(id, before, "baseline");
    await save(id, after, "candidate");
    await save(id, after, "confirmed");
  };
  const fail = async (id: number, fields: Partial<FailedSource> = {}) =>
    saveFailures(db, [{ id, lease: await reserveSource(id), reason: "no_prices", failCount: 1, status: null, waitSeconds: 60, ...fields }]);
  const alertsOf = (sourceId: number) =>
    db
      .select({ id: alerts.id, kind: alerts.kind, detail: alerts.detail, status: alerts.status, changeId: alerts.changeId, attempts: alerts.attempts, error: alerts.lastError, sentAt: alerts.sentAt })
      .from(alerts)
      .where(eq(alerts.sourceId, sourceId))
      .orderBy(alerts.id);
  const kindsOf = async (id: number) => (await alertsOf(id)).map(({ kind }) => kind);
  const makeDue = (id: number) => db.update(alerts).set({ nextAttemptAt: new Date(0) }).where(eq(alerts.sourceId, id));
  const reserveOwn = async (id: number) => (await reserveAlerts(db, ALL)).filter(({ source }) => source?.url === urls.get(id));
  const urls = new Map<number, string>();
  const addKnownSource = async (row = {}) => {
    const id = await addSource(row);
    urls.set(id, (await db.select({ url: sources.url }).from(sources).where(eq(sources.id, id)))[0]!.url);
    return id;
  };

  describe("are written together with their event", () => {
    it("for a confirmed change, but not for a first version, a candidate or noise", async () => {
      const id = await addSource();
      await save(id, "a", "baseline");
      await save(id, "b", "candidate");
      await save(id, "c", "candidate");
      expect(await alertsOf(id)).toEqual([]);

      await save(id, "c", "confirmed");
      const [change] = await db.select().from(changes).where(sql`${changes.sourceId} = ${id} AND ${changes.state} = 'confirmed'`);
      expect(await alertsOf(id)).toMatchObject([{ kind: "change", status: "pending", changeId: change!.id }]);
    });

    it("only once when a call is repeated, and never without the reservation of the page", async () => {
      const id = await addSource();
      await save(id, "a", "baseline");
      await save(id, "b", "candidate");
      expect((await save(id, "b", "confirmed", new Date(0).toISOString())).isSaved).toBe(false);
      expect(await alertsOf(id)).toEqual([]);

      const lease = await reserveSource(id);
      for (const isSaved of [true, false]) expect((await save(id, "b", "confirmed", lease)).isSaved).toBe(isSaved);
      expect(await kindsOf(id)).toEqual(["change"]);
    });

    it("when a page stops being checked, and again when that happens after it was brought back", async () => {
      const id = await addSource();
      await fail(id, { reason: "http_404", failCount: 2 });
      expect(await kindsOf(id)).toEqual([]);
      for (const _ of [1, 2]) {
        await fail(id, { reason: "http_404", failCount: 3, status: "dead" });
        await db.update(sources).set({ status: "active", failCount: 0 }).where(eq(sources.id, id));
      }
      expect(await alertsOf(id)).toMatchObject([{ kind: "source_dead", detail: "http_404" }, { kind: "source_dead" }]);
    });

    it("when prices are missing twice in a row", async () => {
      const id = await addSource();
      await save(id, "a", "baseline");
      await fail(id, { reason: "timeout" });
      await fail(id, { failCount: 2 });
      expect(await kindsOf(id)).toEqual([]);
      await fail(id, { failCount: 2 });
      expect(await kindsOf(id)).toEqual(["no_prices"]);
      await fail(id, { failCount: 3, status: "dead" });
      expect(await kindsOf(id)).toEqual(["no_prices", "source_dead"]);
    });

    it("not about missing prices of a page that never had any", async () => {
      const id = await addSource();
      for (const _ of [1, 2]) await fail(id);
      expect(await kindsOf(id)).toEqual([]);
    });

    it("when prices are missing twice, also with a crash of ours in between, but not after another failure", async () => {
      const [crashed, failed] = [await addSource(), await addSource()];
      for (const id of [crashed, failed]) {
        await save(id, "a", "baseline");
        await fail(id);
      }
      await fail(crashed, { reason: "crashed" });
      await fail(crashed, { failCount: 2 });
      expect(await kindsOf(crashed)).toEqual(["no_prices"]);
      await fail(failed, { reason: "timeout", failCount: 2 });
      expect(await kindsOf(failed)).toEqual([]);
    });

    it("for each page of a run, also when they share a reservation", async () => {
      const ids = [await addSource(), await addSource()];
      const lease = await reserveSource(ids[0]!);
      await db.update(sources).set({ leaseUntil: new Date(lease) }).where(inArray(sources.id, ids));
      await saveFailures(db, ids.map((id) => ({ id, lease, reason: "http_404", failCount: 3, status: "dead" as const, waitSeconds: 60 })));
      for (const id of ids) expect(await kindsOf(id)).toEqual(["source_dead"]);
    });

    it("the first time a page is unstable, not every week, and again after it was fine", async () => {
      const id = await addSource();
      await confirmChange(id, "a", "b");
      const makeUnstable = async () => saveUnstable(db, { id, lease: await reserveSource(id) });
      for (const _ of [1, 2]) await makeUnstable();
      expect(await kindsOf(id)).toEqual(["change", "source_unstable"]);
      expect(await db.select({ state: changes.state }).from(changes).where(eq(changes.sourceId, id))).toEqual([{ state: "confirmed" }]);

      await save(id, "c", "candidate");
      await save(id, "c", "confirmed");
      await makeUnstable();
      expect(await kindsOf(id)).toEqual(["change", "source_unstable", "change", "source_unstable"]);
    });
  });

  describe("are sent", () => {
    it("with the texts of the change", async () => {
      const id = await addKnownSource({ isCanary: true });
      await confirmChange(id, "$20", "$25");
      const [alert] = await reserveOwn(id);
      expect(alert).toEqual({
        id: expect.any(Number),
        kind: "change",
        detail: null,
        createdAt: expect.any(Date),
        source: { company: company.name, url: urls.get(id), isCanary: true },
        change: { id: expect.any(Number), isJudged: false, before: [{ heading: "Pro", text: "$20" }], after: [{ heading: "Pro", text: "$25" }] },
      });
      expect(Math.abs(alert!.createdAt.getTime() - Date.now())).toBeLessThan(60_000);
    });

    it("about the whole system too, which has no page", async () => {
      const dedupeKey = `test:${company.name}`;
      const [added] = await db.insert(alerts).values({ kind: "digest", dedupeKey, detail: "Your week" }).returning({ id: alerts.id });
      try {
        const reserved = (await reserveAlerts(db, ALL)).filter(({ id }) => id === added!.id);
        expect(reserved).toMatchObject([{ kind: "digest", detail: "Your week", source: null, change: null }]);
      } finally {
        await db.delete(alerts).where(eq(alerts.dedupeKey, dedupeKey));
      }
    });

    it("and reserved for 5 minutes", async () => {
      const id = await addKnownSource();
      await confirmChange(id, "$20", "$25");
      await reserveOwn(id);
      const [row] = await db.select({ seconds: sql<number>`extract(epoch FROM next_attempt_at - now())::int` }).from(alerts).where(eq(alerts.sourceId, id));
      expect(row!.seconds).toBeGreaterThan(270);
      expect(row!.seconds).toBeLessThanOrEqual(300);
    });

    it("and known as judged when they have to be sent again", async () => {
      const id = await addKnownSource();
      await confirmChange(id, "$20", "$25");
      const [first] = await reserveOwn(id);
      await saveJudgments(db, [{ alertId: first!.id, changeId: first!.change!.id, isImportant: true, details: { sections: [], reordered: [] } }]);
      await db.update(alerts).set({ nextAttemptAt: sql`now()` }).where(eq(alerts.sourceId, id));
      expect(await reserveOwn(id)).toMatchObject([{ id: first!.id, change: { isJudged: true } }]);
    });

    it("or reported as stuck after two attempts or two hours", async () => {
      const id = await addSource();
      await confirmChange(id, "$20", "$25");
      const pool = new Pool({ connectionString: devUrl });
      const client = await pool.connect();
      try {
        // Rolled back at the end, because the alerts of all pages count.
        await client.query("BEGIN");
        const tx = drizzle(client);
        const own = eq(alerts.sourceId, id);
        await tx.delete(alerts).where(sql`${alerts.sourceId} IS DISTINCT FROM ${id}`);
        expect(await hasStuckAlerts(tx)).toBe(false);
        await tx.update(alerts).set({ attempts: 2 }).where(own);
        expect(await hasStuckAlerts(tx)).toBe(true);
        await tx.update(alerts).set({ attempts: 0, createdAt: new Date(Date.now() - 121 * 60_000) }).where(own);
        expect(await hasStuckAlerts(tx)).toBe(true);
        await tx.update(alerts).set({ status: "sent", attempts: 2 }).where(own);
        expect(await hasStuckAlerts(tx)).toBe(false);
      } finally {
        await client.query("ROLLBACK");
        client.release();
        await pool.end();
      }
    });

    it("by one of several runs at the same time", async () => {
      const id = await addKnownSource();
      await confirmChange(id, "$20", "$25");
      const reserved = await Promise.all(Array.from({ length: 5 }, () => reserveOwn(id)));
      expect(reserved.flat()).toHaveLength(1);
      expect(await reserveOwn(id)).toEqual([]);
    });

    it("again after a crash or an error, until they are marked as sent", async () => {
      const id = await addKnownSource();
      await confirmChange(id, "$20", "$25");
      const [first] = await reserveOwn(id);
      await saveAlertError(db, first!.id, "http_502");
      expect(await alertsOf(id)).toMatchObject([{ status: "pending", attempts: 1, error: "http_502" }]);

      await makeDue(id);
      const [second] = await reserveOwn(id);
      expect(second!.id).toBe(first!.id);
      expect(await hasStuckAlerts(db)).toBe(true);
      await markAlertSent(db, second!.id);
      // A late error of another run must not reopen it.
      await saveAlertError(db, second!.id, "no_answer");
      expect(await alertsOf(id)).toMatchObject([{ status: "sent", attempts: 2, error: null, sentAt: expect.any(Date) }]);
      await makeDue(id);
      expect(await reserveOwn(id)).toEqual([]);
    });

    it("with those that keep failing at the end", async () => {
      const [failing, fresh] = [await addKnownSource(), await addKnownSource()];
      for (const id of [failing, fresh]) await confirmChange(id, "$20", "$25");
      await db.update(alerts).set({ attempts: -1 }).where(eq(alerts.sourceId, fresh));
      expect((await reserveAlerts(db, 1)).map(({ source }) => source?.url)).toEqual([urls.get(fresh)]);
    });

    it("only when the change matters", async () => {
      const [one, two] = [await addKnownSource(), await addKnownSource()];
      for (const id of [one, two]) await confirmChange(id, "$20", "$25");
      const reserved = [...(await reserveOwn(one)), ...(await alertsOf(two))];
      const detailsOf = (isImportant: boolean) => ({
        sections: isImportant ? [{ heading: "Pro", removed: ["$20"], added: ["$25"] }] : [],
        reordered: [],
      });
      const judgment = async (sourceId: number, isImportant: boolean) => {
        const [alert] = await alertsOf(sourceId);
        return { alertId: alert!.id, changeId: alert!.changeId!, isImportant, details: detailsOf(isImportant) };
      };
      expect(reserved).toHaveLength(2);
      await saveJudgments(db, []);
      await saveJudgments(db, [await judgment(one, true), await judgment(two, false)]);

      expect((await alertsOf(one))[0]!.status).toBe("pending");
      expect((await alertsOf(two))[0]!.status).toBe("skipped");
      const saved = await db.select({ isImportant: changes.isImportant, details: changes.details }).from(changes).where(inArray(changes.sourceId, [one, two])).orderBy(changes.id);
      expect(saved).toEqual([true, false].map((isImportant) => ({ isImportant, details: detailsOf(isImportant) })));

      // A late judgment of another run doesn't undo a sent message.
      await markAlertSent(db, (await alertsOf(one))[0]!.id);
      await saveJudgments(db, [await judgment(one, false)]);
      expect((await alertsOf(one))[0]!.status).toBe("sent");
    });
  });

  describe("sum up the week", () => {
    // Long before the first real run. The 10th of January 2000 was a Monday.
    const run = { startedAt: new Date("2000-01-05T10:00:00Z"), finishedAt: new Date("2000-01-05T10:01:00Z") };
    const oldDigests = like(alerts.dedupeKey, "digest:2000-%");
    const oldRuns = sql`${runs.startedAt} < '2001-01-01'`;
    const clean = async () => {
      await db.delete(alerts).where(oldDigests);
      await db.delete(runs).where(oldRuns);
    };
    beforeEach(clean);
    afterAll(clean);

    it("once, from Monday 09:00 in Skopje on, also when Monday was missed", async () => {
      expect(await findDueDigest(db, new Date("2000-01-10T08:00:00Z"))).toBeNull();
      await db.insert(runs).values({ ...run, status: "succeeded" });
      expect(await findDueDigest(db, new Date("2000-01-10T07:59:59Z"))).toBeNull();

      const week = await findDueDigest(db, new Date("2000-01-10T08:00:00Z"));
      expect(week).toMatchObject({ key: "digest:2000-01-10", days: "3 Jan – 10 Jan" });
      expect([week!.start, week!.end].map((time) => new Date(time).toISOString())).toEqual(["2000-01-03T08:00:00.000Z", "2000-01-10T08:00:00.000Z"]);
      expect((await findDueDigest(db, new Date("2000-01-13T20:00:00Z")))!.key).toBe("digest:2000-01-10");

      for (const text of ["first", "second"]) await saveDigest(db, week!, text);
      expect(await db.select({ kind: alerts.kind, detail: alerts.detail }).from(alerts).where(oldDigests)).toEqual([{ kind: "digest", detail: "first" }]);
      expect(await findDueDigest(db, new Date("2000-01-10T08:30:00Z"))).toBeNull();
    });

    it("at 09:00 in summer too", async () => {
      await db.insert(runs).values({ ...run, startedAt: new Date("2000-07-05T10:00:00Z"), status: "succeeded" });
      expect(await findDueDigest(db, new Date("2000-07-10T06:59:59Z"))).toBeNull();
      const week = await findDueDigest(db, new Date("2000-07-10T07:00:00Z"));
      expect(new Date(week!.end).toISOString()).toBe("2000-07-10T07:00:00.000Z");
    });

    it("with its runs, changes and problems, without the test page", async () => {
      const inWeek = new Date("2000-01-06T10:00:00Z");
      await db.insert(runs).values([
        { ...run, startedAt: new Date("2000-01-03T07:59:59Z"), status: "failed", claimed: 1_000 },
        { ...run, status: "succeeded", claimed: 8, fetched: 7, failed: 1, noise: 2 },
        { ...run, status: "failed", claimed: 1 },
        { ...run, startedAt: new Date("2000-01-10T08:00:00Z"), status: "succeeded", claimed: 100 },
      ]);
      const [important, unimportant, canary] = [
        await addSource(), await addSource(), await addSource({ isCanary: true }),
      ];
      await addSource({ status: "dead" });
      for (const id of [important, unimportant, canary]) await confirmChange(id, "a", "b");
      await db.update(sources).set({ status: "dead" }).where(eq(sources.id, canary));
      await db.update(alerts).set({ createdAt: inWeek }).where(inArray(alerts.sourceId, [important, unimportant, canary]));
      await db.update(changes).set({ isImportant: false }).where(eq(changes.sourceId, unimportant));

      const week = await findDueDigest(db, new Date("2000-01-10T09:00:00Z"));
      const summary = await readWeek(db, week!);
      const idOf = async (id: number) => (await alertsOf(id))[0]!.changeId;
      expect(summary).toMatchObject({
        checks: 9,
        failedChecks: 1,
        failedRuns: 1,
        noise: 2,
        important: [{ id: await idOf(important), company: company.name }],
        unimportant: [{ id: await idOf(unimportant), company: company.name }],
      });
      expect(summary.problems.filter((page) => page.company === company.name)).toEqual([{ company: company.name, status: "dead" }]);
      expect(summary.silent).not.toContain(company.name);

      await db.update(alerts).set({ createdAt: new Date("2000-01-03T07:59:59Z") }).where(eq(alerts.sourceId, important));
      await db.update(alerts).set({ createdAt: new Date("2000-01-10T08:00:00Z") }).where(eq(alerts.sourceId, unimportant));
      for (const status of ["blocked", "unstable"] as const) await addSource({ status });
      const others = await readWeek(db, week!);
      expect([others.important, others.unimportant]).toEqual([[], []]);
      const own = others.problems.filter((page) => page.company === company.name);
      expect(own.map(({ status }) => status).sort()).toEqual(["blocked", "dead", "unstable"]);
    });

    it("with the pages that gave no good answer for two days", async () => {
      await db.insert(runs).values({ ...run, status: "succeeded" });
      const week = await findDueDigest(db, new Date("2000-01-10T09:00:00Z"));
      const isSilent = async () => (await readWeek(db, week!)).silent.includes(company.name);
      const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);
      const id = await addSource({ createdAt: hoursAgo(47) });
      expect(await isSilent()).toBe(false);
      await db.update(sources).set({ createdAt: hoursAgo(49) }).where(eq(sources.id, id));
      expect(await isSilent()).toBe(true);
      await save(id, "a", "baseline");
      expect(await isSilent()).toBe(false);
      for (const [hours, expected] of [[47, false], [49, true]] as const) {
        await db.update(snapshots).set({ lastSeenAt: hoursAgo(hours) }).where(eq(snapshots.sourceId, id));
        expect(await isSilent()).toBe(expected);
      }
    });
  });
});
