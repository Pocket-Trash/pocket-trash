ALTER TABLE "maker_image" ADD COLUMN "kind" text DEFAULT 'gallery' NOT NULL;--> statement-breakpoint
ALTER TABLE "maker_image" ADD COLUMN "width" integer;--> statement-breakpoint
ALTER TABLE "maker_image" ADD COLUMN "height" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "maker_image_one_logo_idx" ON "maker_image" ("maker_id","kind") WHERE "kind" <> 'gallery' and "deleted_at" is null;--> statement-breakpoint
ALTER TABLE "maker_image" ADD CONSTRAINT "maker_image_kind_valid" CHECK ("kind" = 'gallery' or ("kind" in ('logo_light', 'logo_dark') and coalesce("width", 0) > 0 and coalesce("height", 0) > 0));