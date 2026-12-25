CREATE TABLE "maker_link" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "maker_link_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1000 CACHE 1),
	"maker_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"url" text NOT NULL,
	"label" text,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maker_link_maker_url_unique" UNIQUE("maker_id","url"),
	CONSTRAINT "maker_link_kind_valid" CHECK ("kind" in ('website', 'instagram', 'facebook', 'youtube', 'x', 'bluesky', 'tiktok', 'reddit', 'threads', 'etsy', 'discord', 'kickstarter', 'patreon', 'pinterest', 'linkedin', 'other')),
	CONSTRAINT "maker_link_url_valid" CHECK ("url" like 'https://%' and char_length("url") <= 2048 and "url" = btrim("url")),
	CONSTRAINT "maker_link_label_valid" CHECK ("label" is null or (char_length("label") between 1 and 80 and "label" = btrim("label"))),
	CONSTRAINT "maker_link_position_valid" CHECK ("position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "maker_link" ADD CONSTRAINT "maker_link_maker_id_makers_id_fkey" FOREIGN KEY ("maker_id") REFERENCES "makers"("id") ON DELETE CASCADE;