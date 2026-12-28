ALTER TABLE "changes" ADD COLUMN "details" jsonb;--> statement-breakpoint
ALTER TABLE "changes" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "changes" ADD COLUMN "previous_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "changes" ADD CONSTRAINT "changes_source_id_occurred_at_unique" UNIQUE("source_id","occurred_at");