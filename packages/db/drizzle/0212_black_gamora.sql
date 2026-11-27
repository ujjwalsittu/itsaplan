ALTER TABLE "project" ADD COLUMN "milestones_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "modules_enabled" boolean DEFAULT true NOT NULL;