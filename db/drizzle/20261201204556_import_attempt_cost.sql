ALTER TABLE "peppol_import_attempts" ADD COLUMN "purpose" text;--> statement-breakpoint
ALTER TABLE "peppol_import_attempts" ADD COLUMN "status" text;--> statement-breakpoint
UPDATE "peppol_import_attempts" SET "status" = CASE WHEN "error" IS NULL THEN 'succeeded' ELSE 'failed' END;--> statement-breakpoint
ALTER TABLE "peppol_import_attempts" ALTER COLUMN "status" SET NOT NULL;--> statement-breakpoint
UPDATE "peppol_import_attempts" SET "purpose" = "stage" WHERE "stage" IN ('classify', 'split', 'extract');--> statement-breakpoint
ALTER TABLE "peppol_import_attempts" ADD COLUMN "reasoning_tokens" integer;--> statement-breakpoint
ALTER TABLE "peppol_import_attempts" ADD COLUMN "cache_read_tokens" integer;--> statement-breakpoint
ALTER TABLE "peppol_import_attempts" ADD COLUMN "cache_write_tokens" integer;--> statement-breakpoint
ALTER TABLE "peppol_import_attempts" ADD COLUMN "cost_usd" numeric(14, 10);--> statement-breakpoint
ALTER TABLE "peppol_import_attempts" ADD COLUMN "generation_id" text;--> statement-breakpoint
ALTER TABLE "peppol_import_attempts" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "peppol_import_attempts" ADD COLUMN "status_code" integer;--> statement-breakpoint
CREATE INDEX "peppol_import_attempts_started_idx" ON "peppol_import_attempts" USING btree ("started_at");