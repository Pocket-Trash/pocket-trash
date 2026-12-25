ALTER TABLE "makers" ADD COLUMN "address_street" text;--> statement-breakpoint
ALTER TABLE "makers" ADD COLUMN "address_city" text;--> statement-breakpoint
ALTER TABLE "makers" ADD COLUMN "address_region" text;--> statement-breakpoint
ALTER TABLE "makers" ADD COLUMN "address_postal_code" text;--> statement-breakpoint
ALTER TABLE "makers" ADD COLUMN "address_country_code" text;--> statement-breakpoint
ALTER TABLE "makers" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "makers" ADD COLUMN "longitude" double precision;--> statement-breakpoint
ALTER TABLE "makers" ADD CONSTRAINT "makers_address_valid" CHECK (("address_street" IS NULL OR (char_length("address_street") BETWEEN 1 AND 200 AND "address_street" = btrim("address_street"))) AND ("address_city" IS NULL OR (char_length("address_city") BETWEEN 1 AND 200 AND "address_city" = btrim("address_city"))) AND ("address_region" IS NULL OR (char_length("address_region") BETWEEN 1 AND 200 AND "address_region" = btrim("address_region"))) AND ("address_postal_code" IS NULL OR (char_length("address_postal_code") BETWEEN 1 AND 200 AND "address_postal_code" = btrim("address_postal_code"))) AND ("address_country_code" IS NULL OR "address_country_code" ~ '^[A-Z]{2}$') AND (CASE WHEN "address_country_code" IS NULL THEN num_nonnulls("address_street", "address_city", "address_region", "address_postal_code") = 0 ELSE num_nonnulls("address_city", "address_postal_code") > 0 END));--> statement-breakpoint
ALTER TABLE "makers" ADD CONSTRAINT "makers_coordinates_valid" CHECK (("latitude" IS NULL OR "latitude" BETWEEN -90 AND 90) AND ("longitude" IS NULL OR "longitude" BETWEEN -180 AND 180));--> statement-breakpoint
ALTER TABLE "makers" ADD CONSTRAINT "makers_location_consistent" CHECK (num_nonnulls("latitude", "longitude") = CASE WHEN "address_country_code" IS NULL THEN 0 ELSE 2 END);--> statement-breakpoint
ALTER TABLE "makers" ADD CONSTRAINT "makers_slug_valid" CHECK ("slug" <> 'map');