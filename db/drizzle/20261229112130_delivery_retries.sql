ALTER TABLE "peppol_document_deliveries" ADD COLUMN "retry_of_delivery_id" text;--> statement-breakpoint
ALTER TABLE "peppol_document_deliveries" ADD COLUMN "started_by_user_id" text;--> statement-breakpoint
ALTER TABLE "peppol_document_deliveries" ADD COLUMN "started_by_api_key_id" text;--> statement-breakpoint
ALTER TABLE "peppol_document_deliveries" ADD COLUMN "started_by_support" boolean DEFAULT false NOT NULL;