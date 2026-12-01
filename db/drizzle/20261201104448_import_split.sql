ALTER TABLE "peppol_import_attempts" ALTER COLUMN "result_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "peppol_import_attempts" ADD COLUMN "file_id" text;--> statement-breakpoint
ALTER TABLE "peppol_import_attempts" ADD CONSTRAINT "peppol_import_attempts_file_id_peppol_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."peppol_files"("id") ON DELETE no action ON UPDATE no action;