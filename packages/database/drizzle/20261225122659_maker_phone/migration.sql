ALTER TABLE "makers" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "makers" ADD CONSTRAINT "makers_phone_valid" CHECK ("phone" IS NULL OR "phone" ~ '^\+[1-9][0-9]{6,14}$');