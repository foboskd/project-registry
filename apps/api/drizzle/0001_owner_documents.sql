CREATE TYPE "public"."attachment_category" AS ENUM('GENERAL', 'CONTRACT', 'INVOICE');--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "category" "attachment_category" DEFAULT 'GENERAL' NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "customer_signed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "payment_received" boolean DEFAULT false NOT NULL;