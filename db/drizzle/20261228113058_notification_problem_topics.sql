ALTER TABLE "peppol_companies" ADD COLUMN "verification_checked_at" timestamp with time zone;--> statement-breakpoint
-- Companies that are older than a day count as looked at, so nobody is told about them.
UPDATE "peppol_companies" SET "verification_checked_at" = now() WHERE "created_at" < now() - interval '1 day';--> statement-breakpoint
-- Built inside the migration's transaction, this index blocks writes to the table
-- until it is done. On a large table, build it first with CREATE INDEX CONCURRENTLY
-- under the same name and definition; this then does nothing.
CREATE INDEX IF NOT EXISTS "peppol_transfer_events_team_created_at_idx" ON "peppol_transfer_events" USING btree ("team_id","created_at");
