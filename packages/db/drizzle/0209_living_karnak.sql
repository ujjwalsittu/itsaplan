ALTER TABLE "issue_waiting" DROP CONSTRAINT "issue_waiting_target_check";--> statement-breakpoint
CREATE INDEX "decision_request_project_idx" ON "decision_request" USING btree ("project_id");