ALTER TABLE "snapshots" ALTER COLUMN "raw_key" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "snapshots" ADD COLUMN "blocks" jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "sources" ADD COLUMN "robots_checked_at" timestamp with time zone;