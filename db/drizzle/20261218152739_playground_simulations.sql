CREATE TYPE "public"."peppol_playground_simulation_type" AS ENUM('incoming_document', 'message_level_response', 'invoice_response', 'delivery_failure');--> statement-breakpoint
CREATE TABLE "peppol_playground_simulations" (
	"id" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"company_id" text NOT NULL,
	"type" "peppol_playground_simulation_type" NOT NULL,
	"outcome" text NOT NULL,
	"document_id" text,
	"related_document_id" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"run_rules" boolean NOT NULL,
	"webhook_events" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "peppol_playground_simulations" ADD CONSTRAINT "peppol_playground_simulations_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "peppol_playground_simulations" ADD CONSTRAINT "peppol_playground_simulations_company_id_peppol_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."peppol_companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "peppol_playground_simulations" ADD CONSTRAINT "peppol_playground_simulations_document_id_peppol_transmitted_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."peppol_transmitted_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "peppol_playground_simulations" ADD CONSTRAINT "peppol_playground_simulations_related_document_id_peppol_transmitted_documents_id_fk" FOREIGN KEY ("related_document_id") REFERENCES "public"."peppol_transmitted_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "peppol_playground_simulations_team_idx" ON "peppol_playground_simulations" USING btree ("team_id","created_at");--> statement-breakpoint
CREATE INDEX "peppol_playground_simulations_company_idx" ON "peppol_playground_simulations" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "peppol_playground_simulations_document_idx" ON "peppol_playground_simulations" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "peppol_playground_simulations_related_document_idx" ON "peppol_playground_simulations" USING btree ("related_document_id");