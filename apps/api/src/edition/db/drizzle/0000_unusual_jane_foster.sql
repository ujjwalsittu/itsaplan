CREATE TABLE "agent_budget" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" integer NOT NULL,
	"scope" text NOT NULL,
	"team_id" integer,
	"agent_id" integer,
	"monthly_limit_usd" numeric(12, 2) NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_budget_target_unique" UNIQUE NULLS NOT DISTINCT("workspace_id","scope","team_id","agent_id"),
	CONSTRAINT "agent_budget_scope_check" CHECK (("agent_budget"."scope" = 'workspace' AND "agent_budget"."team_id" IS NULL AND "agent_budget"."agent_id" IS NULL)
        OR ("agent_budget"."scope" = 'team' AND "agent_budget"."team_id" IS NOT NULL AND "agent_budget"."agent_id" IS NULL)
        OR ("agent_budget"."scope" = 'agent' AND "agent_budget"."agent_id" IS NOT NULL AND "agent_budget"."team_id" IS NULL)),
	CONSTRAINT "agent_budget_limit_check" CHECK ("agent_budget"."monthly_limit_usd" > 0)
);
--> statement-breakpoint
ALTER TABLE "agent_budget" ADD CONSTRAINT "agent_budget_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_budget" ADD CONSTRAINT "agent_budget_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_budget" ADD CONSTRAINT "agent_budget_agent_id_ai_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_budget" ADD CONSTRAINT "agent_budget_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;