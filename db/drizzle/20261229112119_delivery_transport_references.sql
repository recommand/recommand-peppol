ALTER TABLE "peppol_document_deliveries" ADD COLUMN "peppol_message_id" text;--> statement-breakpoint
ALTER TABLE "peppol_document_deliveries" ADD COLUMN "peppol_conversation_id" text;--> statement-breakpoint
ALTER TABLE "peppol_document_deliveries" ADD COLUMN "envelope_id" text;--> statement-breakpoint
ALTER TABLE "peppol_document_deliveries" ADD COLUMN "received_peppol_signal_message" text;--> statement-breakpoint
CREATE INDEX "peppol_document_deliveries_envelope_idx" ON "peppol_document_deliveries" USING btree ("envelope_id") WHERE "peppol_document_deliveries"."envelope_id" is not null;