ALTER TABLE "notification" DROP CONSTRAINT "notification_type_check";--> statement-breakpoint
ALTER TABLE "notification" DROP CONSTRAINT "notification_target_check";--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "project_update_id" integer;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_project_update_id_project_update_id_fk" FOREIGN KEY ("project_update_id") REFERENCES "public"."project_update"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_project_update_idx" ON "notification" USING btree ("project_update_id") WHERE "notification"."project_update_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_type_check" CHECK ("notification"."type" IN ('assigned', 'mentioned', 'commented', 'state_changed', 'reacted', 'decision', 'project_update'));--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_target_check" CHECK (("notification"."issue_id" IS NOT NULL)::int + ("notification"."document_id" IS NOT NULL)::int + ("notification"."project_update_id" IS NOT NULL)::int = 1);