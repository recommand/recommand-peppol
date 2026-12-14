CREATE TABLE "peppol_team_branding" (
	"team_id" text PRIMARY KEY NOT NULL,
	"display_name" text,
	"logo_key" text,
	"primary_color" text,
	"primary_text_color" text,
	"secondary_color" text,
	"secondary_text_color" text,
	"corner_radius" integer,
	"font_family" text,
	"support_email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "peppol_team_branding" ADD CONSTRAINT "peppol_team_branding_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;