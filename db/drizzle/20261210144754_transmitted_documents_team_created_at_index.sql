-- Databases that ran scripts/backfill-transmitted-document-search.ts already have
-- this index under the same name, built concurrently; for them this does nothing.
CREATE INDEX IF NOT EXISTS "peppol_transmitted_documents_team_created_at_idx" ON "peppol_transmitted_documents" USING btree ("team_id","created_at" DESC NULLS LAST);
