import type { Block, ChangeSummary } from "@verishift/core";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

const id = () => bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity();
const fk = (name: string) => bigint(name, { mode: "number" });
const tz = (name: string) => timestamp(name, { withTimezone: true });
const counter = (name: string) => integer(name).notNull().default(0);

export const sourceKind = pgEnum("source_kind", ["pricing", "changelog", "releases"]);
export const sourceStatus = pgEnum("source_status", ["active", "unstable", "blocked", "dead"]);
export const snapshotOrigin = pgEnum("snapshot_origin", ["live", "wayback", "commoncrawl"]);
export const changeState = pgEnum("change_state", [
  "candidate",
  "confirmed",
  "ab_flip",
  "historical",
  "extracted",
]);
export const alertKind = pgEnum("alert_kind", [
  "change",
  "source_dead",
  "source_unstable",
  "no_prices",
  "run_failed",
  "digest",
]);
export const alertStatus = pgEnum("alert_status", ["pending", "sent", "skipped"]);
export const runStatus = pgEnum("run_status", ["running", "succeeded", "failed"]);

export const CHANGE_TYPES = ["price", "offer", "plan", "limit", "feature", "model", "support", "terms", "announcement", "direction"] as const;

export interface Highlight {
  type: (typeof CHANGE_TYPES)[number];
  text: string;
}

// What the website shows of a change: the old and the new lines and what they mean for the prices, without the rest of the page.
export type ChangeDetails = Pick<ChangeSummary, "sections" | "reordered" | "claims">;

export const companies = pgTable("companies", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  website: text("website").notNull(),
  isHidden: boolean("is_hidden").notNull().default(false),
  createdAt: tz("created_at").notNull().defaultNow(),
});

export const sources = pgTable("sources", {
  id: id(),
  companyId: fk("company_id")
    .notNull()
    .references(() => companies.id, { onDelete: "restrict" }),
  url: text("url").notNull(),
  normalizedUrl: text("normalized_url").notNull().unique(),
  kind: sourceKind("kind").notNull(),
  isCanary: boolean("is_canary").notNull().default(false),
  etag: text("etag"),
  lastModified: text("last_modified"),
  nextCheckAt: tz("next_check_at").notNull().defaultNow(),
  leaseUntil: tz("lease_until"),
  failCount: counter("fail_count"),
  status: sourceStatus("status").notNull().default("active"),
  statusReason: text("status_reason"),
  robotsCheckedAt: tz("robots_checked_at"),
  candidateStreak: counter("candidate_streak"),
  baselineSnapshotId: fk("baseline_snapshot_id").references((): AnyPgColumn => snapshots.id, {
    onDelete: "restrict",
  }),
  createdAt: tz("created_at").notNull().defaultNow(),
});

export const snapshots = pgTable(
  "snapshots",
  {
    id: id(),
    sourceId: fk("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "restrict" }),
    fetchedAt: tz("fetched_at").notNull().defaultNow(),
    lastSeenAt: tz("last_seen_at").notNull().defaultNow(),
    origin: snapshotOrigin("origin").notNull(),
    httpStatus: integer("http_status").notNull(),
    canonVersion: integer("canon_version").notNull(),
    contentHash: text("content_hash").notNull(),
    blocks: jsonb("blocks").$type<Block[]>().notNull(),
    blockHashes: jsonb("block_hashes").$type<string[]>().notNull(),
    // Null once the stored HTML of an old version is deleted.
    rawKey: text("raw_key"),
  },
  (table) => [unique().on(table.sourceId, table.canonVersion, table.contentHash)],
);

export const changes = pgTable(
  "changes",
  {
    id: id(),
    sourceId: fk("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "restrict" }),
    prevSnapshotId: fk("prev_snapshot_id")
      .notNull()
      .references(() => snapshots.id, { onDelete: "restrict" }),
    newSnapshotId: fk("new_snapshot_id")
      .notNull()
      .references(() => snapshots.id, { onDelete: "restrict" }),
    state: changeState("state").notNull().default("candidate"),
    recheckAt: tz("recheck_at"),
    changedBlocks: jsonb("changed_blocks").$type<string[]>().notNull(),
    // Null until the alert is processed, and when the two texts could not be compared.
    details: jsonb("details").$type<ChangeDetails>(),
    // Null until the alert is processed, or when the two texts could not be compared. Unimportant changes stay out of the alerts and off the website.
    isImportant: boolean("is_important"),
    // What changed, in one checked sentence. Null until there is one: then only the lines are shown.
    sentence: text("sentence"),
    // The other things that changed, most important first.
    highlights: jsonb("highlights").$type<Highlight[]>().notNull().default([]),
    // Real, but worth less attention, such as a new number of integrations. The website shows it smaller.
    isMinor: boolean("is_minor").notNull().default(false),
    // When an imported old change happened. Null for a change that we saw ourselves.
    occurredAt: tz("occurred_at"),
    // When the second check saw the change too.
    confirmedAt: tz("confirmed_at"),
    // The last time the old version was on the page, so the change happened after it.
    previousSeenAt: tz("previous_seen_at"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  // Null dates never collide, so this only keeps an import from saving an old change twice.
  (table) => [unique().on(table.sourceId, table.occurredAt)],
);

// Messages to send. A row is written in the same transaction as its event, so no event is left without one.
export const alerts = pgTable(
  "alerts",
  {
    id: id(),
    kind: alertKind("kind").notNull(),
    channel: text("channel").notNull().default("telegram"),
    // One message per event, also when the event is saved twice.
    dedupeKey: text("dedupe_key").notNull().unique(),
    sourceId: fk("source_id").references(() => sources.id, { onDelete: "restrict" }),
    changeId: fk("change_id").references(() => changes.id, { onDelete: "restrict" }),
    // The reason of a failure, the id of a failed run or the text of a digest.
    detail: text("detail"),
    status: alertStatus("status").notNull().default("pending"),
    attempts: counter("attempts"),
    // Moved into the future while a run is sending the alert, so no other run sends it too.
    nextAttemptAt: tz("next_attempt_at").notNull().defaultNow(),
    lastError: text("last_error"),
    createdAt: tz("created_at").notNull().defaultNow(),
    sentAt: tz("sent_at"),
  },
  (table) => [check("alerts_change_has_id", sql`${table.kind} <> 'change' OR ${table.changeId} IS NOT NULL`)],
);

export const runs = pgTable("runs", {
  id: id(),
  startedAt: tz("started_at").notNull().defaultNow(),
  finishedAt: tz("finished_at"),
  status: runStatus("status").notNull().default("running"),
  error: text("error"),
  claimed: counter("claimed"),
  fetched: counter("fetched"),
  changed: counter("changed"),
  confirmed: counter("confirmed"),
  noise: counter("noise"),
  failed: counter("failed"),
  subrequests: counter("subrequests"),
  llmCalls: counter("llm_calls"),
  tokens: counter("tokens"),
});
