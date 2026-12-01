CREATE TABLE "git_user_mapping" (
	"id" serial PRIMARY KEY NOT NULL,
	"connection_id" integer NOT NULL,
	"provider_login" text NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "git_user_mapping_user_uq" UNIQUE("connection_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "git_issue_link" ADD COLUMN "synced_hashes" jsonb;--> statement-breakpoint
ALTER TABLE "git_user_mapping" ADD CONSTRAINT "git_user_mapping_connection_id_git_provider_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."git_provider_connection"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "git_user_mapping" ADD CONSTRAINT "git_user_mapping_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "git_user_mapping_login_uq" ON "git_user_mapping" USING btree ("connection_id",lower("provider_login"));