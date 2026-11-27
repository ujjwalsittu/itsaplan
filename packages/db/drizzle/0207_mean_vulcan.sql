CREATE TABLE "brief_visit" (
	"user_id" text PRIMARY KEY NOT NULL,
	"last_seen_at" timestamp with time zone,
	"slack_brief_sent_on" date,
	"slack_alerts_sent_on" date
);
--> statement-breakpoint
CREATE TABLE "decision_request" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"issue_id" integer NOT NULL,
	"asked_user_id" text NOT NULL,
	"asked_by_user_id" text,
	"question" text NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"answer" text DEFAULT '' NOT NULL,
	"answered_by_user_id" text,
	"answered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decision_request_status_check" CHECK ("decision_request"."status" IN ('open', 'answered', 'withdrawn'))
);
--> statement-breakpoint
CREATE TABLE "issue_waiting" (
	"id" serial PRIMARY KEY NOT NULL,
	"issue_id" integer NOT NULL,
	"waiting_on_user_id" text,
	"waiting_on_text" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "issue_waiting_target_check" CHECK ("issue_waiting"."waiting_on_user_id" IS NOT NULL OR length("issue_waiting"."waiting_on_text") > 0)
);
--> statement-breakpoint
CREATE TABLE "project_update" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"health" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"author_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_update_health_check" CHECK ("project_update"."health" IN ('on_track', 'at_risk', 'off_track'))
);
--> statement-breakpoint
ALTER TABLE "notification" DROP CONSTRAINT "notification_type_check";--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "decision_id" integer;--> statement-breakpoint
ALTER TABLE "user_preference" ADD COLUMN "brief_summary_agent_id" integer;--> statement-breakpoint
ALTER TABLE "brief_visit" ADD CONSTRAINT "brief_visit_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_request" ADD CONSTRAINT "decision_request_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_request" ADD CONSTRAINT "decision_request_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_request" ADD CONSTRAINT "decision_request_asked_user_id_user_id_fk" FOREIGN KEY ("asked_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_request" ADD CONSTRAINT "decision_request_asked_by_user_id_user_id_fk" FOREIGN KEY ("asked_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_request" ADD CONSTRAINT "decision_request_answered_by_user_id_user_id_fk" FOREIGN KEY ("answered_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_waiting" ADD CONSTRAINT "issue_waiting_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_waiting" ADD CONSTRAINT "issue_waiting_waiting_on_user_id_user_id_fk" FOREIGN KEY ("waiting_on_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_waiting" ADD CONSTRAINT "issue_waiting_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update" ADD CONSTRAINT "project_update_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update" ADD CONSTRAINT "project_update_author_user_id_user_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "decision_request_asked_idx" ON "decision_request" USING btree ("asked_user_id","status");--> statement-breakpoint
CREATE INDEX "decision_request_issue_idx" ON "decision_request" USING btree ("issue_id");--> statement-breakpoint
CREATE UNIQUE INDEX "issue_waiting_open_idx" ON "issue_waiting" USING btree ("issue_id") WHERE "issue_waiting"."resolved_at" IS NULL;--> statement-breakpoint
CREATE INDEX "project_update_project_idx" ON "project_update" USING btree ("project_id","created_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_decision_id_decision_request_id_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."decision_request"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_preference" ADD CONSTRAINT "user_preference_brief_summary_agent_id_ai_agent_id_fk" FOREIGN KEY ("brief_summary_agent_id") REFERENCES "public"."ai_agent"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_type_check" CHECK ("notification"."type" IN ('assigned', 'mentioned', 'commented', 'state_changed', 'reacted', 'decision'));
--> statement-breakpoint
CREATE TRIGGER issue_waiting_rev AFTER INSERT OR UPDATE OR DELETE ON issue_waiting
  FOR EACH ROW EXECUTE FUNCTION rev_issue_child('issue_id', 'board');--> statement-breakpoint
CREATE TRIGGER decision_request_rev AFTER INSERT OR UPDATE OR DELETE ON decision_request
  FOR EACH ROW EXECUTE FUNCTION rev_issue_child('issue_id', 'detail');
