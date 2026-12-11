ALTER TABLE "peppol_prepared_sends" ADD COLUMN "api_key_id" text;--> statement-breakpoint
-- The creator is added without NOT NULL first: a document prepared before this migration has no creator to
-- send it for, so it is deleted (a handle only sends for 15 minutes, and sending one afterwards answers that
-- it does not exist), and only then is the column made required. Adding the column locks the table until the
-- migration commits, so a document the previous version of the app prepares meanwhile waits for it and then
-- fails, rather than making the migration fail.
ALTER TABLE "peppol_prepared_sends" ADD COLUMN "created_by_user_id" text;--> statement-breakpoint
ALTER TABLE "peppol_prepared_sends" ADD COLUMN "grant_id" text;--> statement-breakpoint
DELETE FROM "peppol_prepared_sends" WHERE "created_by_user_id" IS NULL;--> statement-breakpoint
ALTER TABLE "peppol_prepared_sends" ALTER COLUMN "created_by_user_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "peppol_prepared_sends" ADD CONSTRAINT "peppol_prepared_sends_api_key_id_api_keys_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "peppol_prepared_sends" ADD CONSTRAINT "peppol_prepared_sends_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "peppol_prepared_sends" ADD CONSTRAINT "peppol_prepared_sends_grant_id_oauth_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."oauth_grants"("id") ON DELETE cascade ON UPDATE no action;