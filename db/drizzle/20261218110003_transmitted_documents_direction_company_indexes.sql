-- Built inside the migration's transaction, these indexes block writes to the table
-- until they are done. On a large table, build them first with CREATE INDEX
-- CONCURRENTLY under the same names and definitions; this then does nothing.
CREATE INDEX IF NOT EXISTS "peppol_transmitted_documents_team_direction_created_at_idx" ON "peppol_transmitted_documents" USING btree ("team_id","direction","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "peppol_transmitted_documents_team_company_created_at_idx" ON "peppol_transmitted_documents" USING btree ("team_id","company_id","created_at" DESC NULLS LAST);
