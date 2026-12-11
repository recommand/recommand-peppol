ALTER TABLE "peppol_document_download_links" ADD COLUMN "api_key_id" text;--> statement-breakpoint
-- The creator is added without NOT NULL first: a link made before this migration has no creator to check
-- again, so it is deleted (links only work for 15 minutes, and opening one afterwards answers that it does
-- not exist), and only then is the column made required. Adding the column locks the table until the
-- migration commits, so a link the previous version of the app tries to make meanwhile waits for it and
-- then fails, rather than making the migration fail.
ALTER TABLE "peppol_document_download_links" ADD COLUMN "created_by_user_id" text;--> statement-breakpoint
ALTER TABLE "peppol_document_download_links" ADD COLUMN "grant_id" text;--> statement-breakpoint
DELETE FROM "peppol_document_download_links" WHERE "created_by_user_id" IS NULL;--> statement-breakpoint
ALTER TABLE "peppol_document_download_links" ALTER COLUMN "created_by_user_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "peppol_document_download_links" ADD CONSTRAINT "peppol_document_download_links_api_key_id_api_keys_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "peppol_document_download_links" ADD CONSTRAINT "peppol_document_download_links_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "peppol_document_download_links" ADD CONSTRAINT "peppol_document_download_links_grant_id_oauth_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."oauth_grants"("id") ON DELETE cascade ON UPDATE no action;