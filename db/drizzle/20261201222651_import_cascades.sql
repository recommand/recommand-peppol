ALTER TABLE "peppol_files" DROP CONSTRAINT "peppol_files_import_id_peppol_imports_id_fk";
--> statement-breakpoint
ALTER TABLE "peppol_import_attempts" DROP CONSTRAINT "peppol_import_attempts_file_id_peppol_files_id_fk";
--> statement-breakpoint
ALTER TABLE "peppol_imports" DROP CONSTRAINT "peppol_imports_inbound_address_id_peppol_inbound_addresses_id_fk";
--> statement-breakpoint
ALTER TABLE "peppol_files" ADD CONSTRAINT "peppol_files_import_id_peppol_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."peppol_imports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "peppol_import_attempts" ADD CONSTRAINT "peppol_import_attempts_file_id_peppol_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."peppol_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "peppol_imports" ADD CONSTRAINT "peppol_imports_inbound_address_id_peppol_inbound_addresses_id_fk" FOREIGN KEY ("inbound_address_id") REFERENCES "public"."peppol_inbound_addresses"("id") ON DELETE set null ON UPDATE no action;