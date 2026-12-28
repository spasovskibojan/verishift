-- Each part of the system gets only the rights it needs, table by table, so a new table is closed until it is granted.
-- The roles can't log in yet: this file is public, so the password is set by hand with `pnpm db:login`.
-- Never create them in the Neon console, because its roles may read and write everything.
DO $$
DECLARE
	name text;
BEGIN
	FOREACH name IN ARRAY ARRAY['pipeline_writer', 'web_reader', 'backup_reader'] LOOP
		IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = name) THEN
			EXECUTE format('CREATE ROLE %I NOLOGIN', name);
		END IF;
	END LOOP;
END
$$;--> statement-breakpoint
GRANT USAGE ON SCHEMA "public" TO "pipeline_writer", "web_reader", "backup_reader";--> statement-breakpoint
-- The Worker. It never deletes a row.
GRANT SELECT ON "companies" TO "pipeline_writer";--> statement-breakpoint
GRANT SELECT, UPDATE ON "sources" TO "pipeline_writer";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "snapshots", "changes", "alerts", "runs" TO "pipeline_writer";--> statement-breakpoint
-- The website. The texts of whole pages and the alerts stay closed.
GRANT SELECT ON "companies", "sources", "changes", "runs" TO "web_reader";--> statement-breakpoint
ALTER ROLE "web_reader" SET statement_timeout = '3s';--> statement-breakpoint
-- The backup. pg_dump stops at the first table or sequence that it can't read, so every new one has to be added.
GRANT USAGE ON SCHEMA "drizzle" TO "backup_reader";--> statement-breakpoint
GRANT SELECT ON "companies", "sources", "snapshots", "changes", "alerts", "runs", "drizzle"."__drizzle_migrations" TO "backup_reader";--> statement-breakpoint
GRANT SELECT ON SEQUENCE "companies_id_seq", "sources_id_seq", "snapshots_id_seq", "changes_id_seq", "alerts_id_seq", "runs_id_seq", "drizzle"."__drizzle_migrations_id_seq" TO "backup_reader";
