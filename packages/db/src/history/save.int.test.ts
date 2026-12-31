import { CANON_VERSION } from "@verishift/core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { alerts, changes, snapshots } from "../schema.ts";
import { devUrl, TestCompany } from "../testing/dev-database.ts";
import { saveHistory } from "./save.ts";
import type { OldChange, OldVersion } from "./timeline.ts";

const day = (number: number) => new Date(Date.UTC(2026, 0, number));
const version = (contentHash: string, first: number, last = first): OldVersion => ({
  contentHash,
  blockHashes: [contentHash],
  blocks: [{ heading: "Pro", text: contentHash }],
  firstSeenAt: day(first),
  lastSeenAt: day(last),
  copies: 1,
});
const historyOf = (...versions: OldVersion[]) => ({
  versions,
  changes: versions.slice(1).map((after, index) => ({
    before: versions[index]!,
    after,
    changedBlocks: [versions[index]!.contentHash, after.contentHash],
    details: { sections: [{ heading: "Pro", removed: [versions[index]!.contentHash], added: [after.contentHash] }], reordered: [] },
  })),
});

describe.skipIf(!devUrl)("saving history on Neon dev", { timeout: 60_000 }, () => {
  const company = new TestCompany();
  const { db } = company;
  let sourceId = 0;

  beforeAll(() => company.create(), 60_000);
  beforeEach(async () => {
    await company.removeSources();
    [sourceId] = (await company.addSources([{}])) as [number];
  });
  afterAll(() => company.remove(), 60_000);

  const readChanges = () => db.select().from(changes).where(eq(changes.sourceId, sourceId)).orderBy(changes.occurredAt);
  const readVersions = () => db.select().from(snapshots).where(eq(snapshots.sourceId, sourceId)).orderBy(snapshots.fetchedAt);
  const full = historyOf(version("$20", 1, 3), version("$25", 5), version("$20", 8, 9));

  it("saves versions and changes with the dates of the copies, and no alert", async () => {
    expect(await saveHistory(db, sourceId, full)).toEqual({ versions: 2, changes: 2, removed: 0 });

    const versions = await readVersions();
    expect(versions).toMatchObject([
      { origin: "commoncrawl", httpStatus: 200, canonVersion: CANON_VERSION, contentHash: "$20", blockHashes: ["$20"], rawKey: null, fetchedAt: day(1), lastSeenAt: day(3) },
      { contentHash: "$25", fetchedAt: day(5), lastSeenAt: day(5) },
    ]);
    const [old, next] = versions.map(({ id }) => id);
    expect(await readChanges()).toMatchObject([
      { state: "historical", isImportant: null, prevSnapshotId: old, newSnapshotId: next, previousSeenAt: day(3), occurredAt: day(5), changedBlocks: ["$20", "$25"], details: full.changes[0]!.details },
      { state: "historical", isImportant: null, prevSnapshotId: next, newSnapshotId: old, previousSeenAt: day(5), occurredAt: day(8) },
    ]);
    expect(await db.select().from(alerts).where(eq(alerts.sourceId, sourceId))).toEqual([]);
  });

  it("changes nothing the second time", async () => {
    await saveHistory(db, sourceId, full);
    const before = [await readVersions(), await readChanges()];
    expect(await saveHistory(db, sourceId, full)).toEqual({ versions: 0, changes: 0, removed: 0 });
    expect([await readVersions(), await readChanges()]).toEqual(before);
  });

  it("removes only the old changes that are gone", async () => {
    await saveHistory(db, sourceId, full);
    const [live] = await readVersions();
    await db.insert(changes).values({ sourceId, prevSnapshotId: live!.id, newSnapshotId: live!.id, changedBlocks: [], state: "confirmed" });
    expect(await saveHistory(db, sourceId, historyOf(version("$20", 1, 3), version("$25", 5)))).toEqual({ versions: 0, changes: 0, removed: 1 });
    expect((await readChanges()).map(({ state }) => state).sort()).toEqual(["confirmed", "historical"]);
    expect(await saveHistory(db, sourceId, historyOf())).toMatchObject({ removed: 1 });
  });

  it("keeps a verdict until the change shows other lines", async () => {
    const [change] = full.changes;
    const save = (fields: Partial<OldChange>) => saveHistory(db, sourceId, { ...full, changes: [{ ...change!, ...fields }] });
    await save({});
    const id = (await readChanges())[0]!.id;
    await db.update(changes).set({ isImportant: true, sentence: "Pro costs more.", highlights: [{ type: "feature", text: "SSO" }], isMinor: true }).where(eq(changes.id, id));

    await save({ changedBlocks: ["other"] });
    expect(await readChanges()).toMatchObject([{ id, isImportant: true, sentence: "Pro costs more.", highlights: [{ type: "feature", text: "SSO" }], isMinor: true, changedBlocks: ["other"] }]);
    await save({ details: { sections: [], reordered: ["Pro"] } });
    expect(await readChanges()).toMatchObject([{ id, isImportant: null, sentence: null, highlights: [], isMinor: false, details: { sections: [], reordered: ["Pro"] } }]);
  });

  it("never changes a version of our own checks", async () => {
    const own = { sourceId, origin: "live" as const, httpStatus: 200, canonVersion: CANON_VERSION, contentHash: "$25", blocks: [], blockHashes: ["own"], rawKey: "raw/own" };
    await db.insert(snapshots).values(own);
    const read = () => db.select().from(snapshots).where(eq(snapshots.contentHash, "$25"));
    const before = await read();
    await saveHistory(db, sourceId, full);
    expect(await read()).toEqual(before);
    expect((await readChanges())[0]).toMatchObject({ newSnapshotId: before[0]!.id });
  });
});
