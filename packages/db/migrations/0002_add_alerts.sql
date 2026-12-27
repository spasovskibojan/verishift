CREATE TYPE "public"."alert_kind" AS ENUM('change', 'source_dead', 'source_unstable', 'no_prices', 'run_failed', 'digest');--> statement-breakpoint
CREATE TYPE "public"."alert_status" AS ENUM('pending', 'sent', 'skipped');--> statement-breakpoint
CREATE TABLE "alerts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "alerts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" "alert_kind" NOT NULL,
	"channel" text DEFAULT 'telegram' NOT NULL,
	"dedupe_key" text NOT NULL,
	"source_id" bigint,
	"change_id" bigint,
	"detail" text,
	"status" "alert_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "alerts_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "alerts_change_has_id" CHECK ("alerts"."kind" <> 'change' OR "alerts"."change_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "changes" ADD COLUMN "is_important" boolean;--> statement-breakpoint
ALTER TABLE "changes" ADD COLUMN "occurred_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_change_id_changes_id_fk" FOREIGN KEY ("change_id") REFERENCES "public"."changes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Changes confirmed before this table existed get their alert too, except those of our own test page.
INSERT INTO "alerts" ("kind", "dedupe_key", "source_id", "change_id", "created_at")
SELECT 'change', 'change:' || changes.id, changes.source_id, changes.id, coalesce(changes.recheck_at, changes.created_at)
FROM "changes" JOIN "sources" ON sources.id = changes.source_id
WHERE changes.state = 'confirmed' AND NOT sources.is_canary
ORDER BY changes.id;
