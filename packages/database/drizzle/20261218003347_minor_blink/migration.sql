CREATE TABLE "user_notifications" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "user_notifications_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" bigint NOT NULL,
	"send_id" text NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"toasted_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	CONSTRAINT "user_notifications_send_id_user_id_unique" UNIQUE("send_id","user_id"),
	CONSTRAINT "user_notifications_title_length" CHECK (char_length(btrim("title")) between 1 and 200),
	CONSTRAINT "user_notifications_message_length" CHECK (char_length(btrim("message")) between 1 and 5000),
	CONSTRAINT "user_notifications_send_id_length" CHECK (char_length("send_id") between 1 and 200)
);
--> statement-breakpoint
CREATE INDEX "user_notifications_user_id_created_at_idx" ON "user_notifications" ("user_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;