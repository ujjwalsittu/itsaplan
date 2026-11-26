CREATE TABLE "issue_module" (
	"issue_id" integer NOT NULL,
	"module_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_module_issue_id_module_id_pk" PRIMARY KEY("issue_id","module_id")
);
--> statement-breakpoint
CREATE TABLE "milestone" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"target_date" date,
	"position" double precision DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_module" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"lead_user_id" text,
	"start_date" date,
	"target_date" date,
	"position" double precision DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_module_project_id_name_unique" UNIQUE("project_id","name"),
	CONSTRAINT "project_module_status_check" CHECK ("project_module"."status" IN ('backlog', 'planned', 'in_progress', 'paused', 'completed', 'canceled')),
	CONSTRAINT "project_module_dates_check" CHECK ("project_module"."start_date" IS NULL OR "project_module"."target_date" IS NULL OR "project_module"."target_date" >= "project_module"."start_date")
);
--> statement-breakpoint
ALTER TABLE "issue_link" DROP CONSTRAINT "issue_link_kind_check";--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "milestone_id" integer;--> statement-breakpoint
ALTER TABLE "issue_type" ADD COLUMN "is_epic" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "issue_module" ADD CONSTRAINT "issue_module_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_module" ADD CONSTRAINT "issue_module_module_id_project_module_id_fk" FOREIGN KEY ("module_id") REFERENCES "public"."project_module"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone" ADD CONSTRAINT "milestone_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_module" ADD CONSTRAINT "project_module_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_module" ADD CONSTRAINT "project_module_lead_user_id_user_id_fk" FOREIGN KEY ("lead_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issue_module_module_idx" ON "issue_module" USING btree ("module_id");--> statement-breakpoint
CREATE INDEX "milestone_project_idx" ON "milestone" USING btree ("project_id","position");--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_milestone_id_milestone_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "public"."milestone"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issue_milestone_idx" ON "issue" USING btree ("milestone_id") WHERE "issue"."milestone_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "issue_link" ADD CONSTRAINT "issue_link_kind_check" CHECK ("issue_link"."kind" IN ('blocks', 'relates', 'duplicates', 'start_before', 'finish_before'));--> statement-breakpoint
CREATE TRIGGER issue_module_rev AFTER INSERT OR UPDATE OR DELETE ON issue_module FOR EACH ROW EXECUTE FUNCTION rev_issue_child('issue_id', 'board');
