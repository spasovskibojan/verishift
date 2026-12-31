ALTER TABLE "changes" ADD COLUMN "sentence" text;--> statement-breakpoint
ALTER TABLE "changes" ADD COLUMN "is_minor" boolean DEFAULT false NOT NULL;