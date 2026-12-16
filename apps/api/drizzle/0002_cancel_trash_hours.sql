ALTER TYPE "public"."project_status" ADD VALUE 'CANCELLED';--> statement-breakpoint
ALTER TABLE "tasks" RENAME COLUMN "planned_days" TO "planned_hours";--> statement-breakpoint
ALTER TABLE "tasks" RENAME COLUMN "actual_days" TO "actual_hours";--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_planned_days_positive";--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "planned_hours" SET DATA TYPE numeric(10, 2);--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "actual_hours" SET DATA TYPE numeric(10, 2);--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_planned_hours_positive" CHECK ("tasks"."planned_hours" > 0);