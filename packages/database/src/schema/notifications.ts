import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  pgTable,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { user } from "./users.js";

/** Longest stored notification title, in characters. */
export const userNotificationTitleMaxLength = 200;
/** Longest stored notification Markdown message, in characters. */
export const userNotificationMessageMaxLength = 5000;

/** Title and Markdown message sent to one user; erased with the account. */
export const userNotification = pgTable(
  "user_notifications",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    userId: bigint("user_id", { mode: "number" })
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Caller-chosen ID shared by every recipient of one send; makes retries idempotent. */
    sendId: text("send_id").notNull(),
    title: text("title").notNull(),
    /** Markdown rendered through the shared sanitizer. */
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    /** When a toast announced it; reading also sets this. */
    toastedAt: timestamp("toasted_at", { mode: "date", withTimezone: true }),
    readAt: timestamp("read_at", { mode: "date", withTimezone: true }),
  },
  (table) => [
    unique("user_notifications_send_id_user_id_unique").on(
      table.sendId,
      table.userId,
    ),
    index("user_notifications_user_id_created_at_idx").on(
      table.userId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    check(
      "user_notifications_title_length",
      sql`char_length(btrim(${table.title})) between 1 and ${sql.raw(String(userNotificationTitleMaxLength))}`,
    ),
    check(
      "user_notifications_message_length",
      sql`char_length(btrim(${table.message})) between 1 and ${sql.raw(String(userNotificationMessageMaxLength))}`,
    ),
    check(
      "user_notifications_send_id_length",
      sql`char_length(${table.sendId}) between 1 and 200`,
    ),
  ],
);

/** Stored user notification row. */
export type UserNotification = typeof userNotification.$inferSelect;
