CREATE TABLE "git_comment_link" (
	"id" serial PRIMARY KEY NOT NULL,
	"link_id" integer NOT NULL,
	"activity_id" integer NOT NULL,
	"provider_comment_id" text NOT NULL,
	"posted_here" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "git_comment_link_activity_id_unique" UNIQUE("activity_id"),
	CONSTRAINT "git_comment_link_link_id_provider_comment_id_unique" UNIQUE("link_id","provider_comment_id")
);
--> statement-breakpoint
ALTER TABLE "git_comment_link" ADD CONSTRAINT "git_comment_link_link_id_git_issue_link_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."git_issue_link"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "git_comment_link" ADD CONSTRAINT "git_comment_link_activity_id_issue_activity_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."issue_activity"("id") ON DELETE cascade ON UPDATE no action;