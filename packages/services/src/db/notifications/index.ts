import { type Database, schema } from "@package/database";
import { type Logger, loggerMessages } from "@package/logger";
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { hashLogIdentifier } from "../../logging.js";

/** Notifications shown on one page of the notifications list. */
export const notificationPageSize = 20;

/** One notification as its recipient sees it. */
export type NotificationItem = {
  /** Notification ID. */
  id: number;
  /** Plain-text title. */
  title: string;
  /** Markdown message; render only through the shared sanitizer. */
  message: string;
  /** ISO timestamp of when it was sent. */
  createdAt: string;
  /** Whether the recipient has viewed it. */
  read: boolean;
};

/** One newest-first page of a user's notifications. */
export type NotificationPage = {
  /** Notifications on this page, newest first. */
  items: NotificationItem[];
  /** One-based page number. */
  page: number;
  /** Total pages; at least 1 even when there are no notifications. */
  pageCount: number;
};

/** Notifications claimed for one toast. */
export type NotificationToastClaim = {
  /** How many notifications this claim covered. */
  count: number;
  /** Newest claimed notification, or `null` when nothing was claimed. */
  latest: {
    /** Notification ID. */
    id: number;
    /** Plain-text title. */
    title: string;
  } | null;
};

/** Notification sent to several users at once. */
export type SendNotificationInput = {
  /** Stable ID for this send; repeating it never creates a second copy for a user. */
  sendId: string;
  /** Clerk IDs of the recipients; IDs without an account are skipped. */
  recipientClerkIds: readonly string[];
  /** Title, trimmed and limited to 200 characters. */
  title: string;
  /** Markdown message, trimmed and limited to 5,000 characters. */
  message: string;
};

/** Stores, lists, counts, and marks user notifications. Every read is scoped to one account. */
export type NotificationsService = {
  /**
   * Saves one notification for each recipient that has an account.
   *
   * @param input - Send ID, recipients, and text.
   * @returns How many notifications were created; a retried send returns 0.
   * @throws When the send ID, title, or message is blank or too long.
   * @rejects When persistence or operation logging fails.
   */
  send(input: SendNotificationInput): Promise<number>;
  /**
   * Lists one page of a user's notifications, newest first.
   *
   * @param clerkId - Recipient's Clerk ID.
   * @param page - One-based page number.
   * @returns The requested page; past the end it has no items.
   * @rejects When the lookup or operation logging fails.
   */
  listForClerkId(clerkId: string, page: number): Promise<NotificationPage>;
  /**
   * Counts a user's unread notifications.
   *
   * @param clerkId - Recipient's Clerk ID.
   * @returns The unread count, or 0 for an unknown account.
   * @rejects When the lookup or operation logging fails.
   */
  countUnreadForClerkId(clerkId: string): Promise<number>;
  /**
   * Marks the given notifications read, and toasted, when they belong to the user.
   *
   * @param clerkId - Recipient's Clerk ID.
   * @param ids - Notification IDs the user viewed; other users' IDs are ignored.
   * @returns The user's remaining unread count.
   * @rejects When the update or operation logging fails.
   */
  markReadForClerkId(clerkId: string, ids: readonly number[]): Promise<number>;
  /**
   * Claims the user's unread, untoasted notifications for one toast. Concurrent claims never
   * share a notification, so two tabs show one toast between them.
   *
   * @param clerkId - Recipient's Clerk ID.
   * @returns What this call claimed; empty when another claim or a read got there first.
   * @rejects When the update or operation logging fails.
   */
  claimToastsForClerkId(clerkId: string): Promise<NotificationToastClaim>;
};

/**
 * Trims text and enforces the stored length limit.
 *
 * @param value - Text to check.
 * @param max - Longest allowed trimmed length.
 * @param field - Field name used in the error.
 * @returns The trimmed text.
 * @throws When the trimmed text is empty or too long.
 */
function requireText(value: string, max: number, field: string) {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max)
    throw new Error(`Notification ${field} must be 1 to ${max} characters.`);
  return trimmed;
}

/**
 * Creates the user notification service.
 *
 * @param db - Application database.
 * @param logger - Operation logger.
 * @returns Account-scoped notification operations.
 */
export function createNotificationsService(
  db: Database,
  logger: Logger,
): NotificationsService {
  /**
   * Looks up the user ID behind a Clerk ID.
   *
   * @param clerkId - Clerk ID to resolve.
   * @returns The user ID, or `undefined` for an unknown account.
   */
  const userIdFor = async (clerkId: string) => {
    const [row] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.clerkId, clerkId))
      .limit(1);
    return row?.id;
  };

  /**
   * Counts unread notifications for a user.
   *
   * @param userId - Recipient's user ID.
   * @returns The unread count.
   */
  const countUnread = async (userId: number) => {
    const [row] = await db
      .select({ value: count() })
      .from(schema.userNotification)
      .where(
        and(
          eq(schema.userNotification.userId, userId),
          isNull(schema.userNotification.readAt),
        ),
      );
    return row?.value ?? 0;
  };

  return {
    /** @inheritdoc */
    async send(input) {
      const sendId = requireText(input.sendId, 200, "send ID");
      const title = requireText(
        input.title,
        schema.userNotificationTitleMaxLength,
        "title",
      );
      const message = requireText(
        input.message,
        schema.userNotificationMessageMaxLength,
        "message",
      );
      if (!input.recipientClerkIds.length) return 0;
      return await logger.operation(
        loggerMessages.database.notifications.send,
        async () => {
          const created = await db.execute(sql`
            insert into user_notifications (user_id, send_id, title, message)
            select id, ${sendId}, ${title}, ${message} from users
            where ${inArray(schema.user.clerkId, [...input.recipientClerkIds])}
            on conflict (send_id, user_id) do nothing
            returning id
          `);
          return created.rows.length;
        },
        {
          attributes: {
            recipientCount: input.recipientClerkIds.length,
            sendIdHash: hashLogIdentifier(sendId),
          },
        },
      );
    },
    /** @inheritdoc */
    async listForClerkId(clerkId, page) {
      return await logger.operation(
        loggerMessages.database.notifications.listForClerkId,
        async () => {
          const userId = await userIdFor(clerkId);
          if (userId === undefined) return { items: [], page, pageCount: 1 };
          const owned = eq(schema.userNotification.userId, userId);
          const [rows, [total]] = await Promise.all([
            db
              .select({
                createdAt: schema.userNotification.createdAt,
                id: schema.userNotification.id,
                message: schema.userNotification.message,
                readAt: schema.userNotification.readAt,
                title: schema.userNotification.title,
              })
              .from(schema.userNotification)
              .where(owned)
              .orderBy(
                desc(schema.userNotification.createdAt),
                desc(schema.userNotification.id),
              )
              .limit(notificationPageSize)
              .offset((page - 1) * notificationPageSize),
            db
              .select({ value: count() })
              .from(schema.userNotification)
              .where(owned),
          ]);
          return {
            items: rows.map((row) => ({
              createdAt: row.createdAt.toISOString(),
              id: row.id,
              message: row.message,
              read: row.readAt !== null,
              title: row.title,
            })),
            page,
            pageCount: Math.max(
              1,
              Math.ceil((total?.value ?? 0) / notificationPageSize),
            ),
          };
        },
        { attributes: { clerkIdHash: hashLogIdentifier(clerkId), page } },
      );
    },
    /** @inheritdoc */
    async countUnreadForClerkId(clerkId) {
      return await logger.operation(
        loggerMessages.database.notifications.countUnreadForClerkId,
        async () => {
          const userId = await userIdFor(clerkId);
          return userId === undefined ? 0 : await countUnread(userId);
        },
        { attributes: { clerkIdHash: hashLogIdentifier(clerkId) } },
      );
    },
    /** @inheritdoc */
    async markReadForClerkId(clerkId, ids) {
      return await logger.operation(
        loggerMessages.database.notifications.markReadForClerkId,
        async () => {
          const userId = await userIdFor(clerkId);
          if (userId === undefined) return 0;
          if (ids.length)
            await db
              .update(schema.userNotification)
              .set({
                readAt: sql`now()`,
                toastedAt: sql`coalesce(${schema.userNotification.toastedAt}, now())`,
              })
              .where(
                and(
                  eq(schema.userNotification.userId, userId),
                  inArray(schema.userNotification.id, [...ids]),
                  isNull(schema.userNotification.readAt),
                ),
              );
          return await countUnread(userId);
        },
        {
          attributes: {
            clerkIdHash: hashLogIdentifier(clerkId),
            idCount: ids.length,
          },
        },
      );
    },
    /** @inheritdoc */
    async claimToastsForClerkId(clerkId) {
      return await logger.operation(
        loggerMessages.database.notifications.claimToastsForClerkId,
        async () => {
          const userId = await userIdFor(clerkId);
          if (userId === undefined) return { count: 0, latest: null };
          const claimed = await db
            .update(schema.userNotification)
            .set({ toastedAt: sql`now()` })
            .where(
              and(
                eq(schema.userNotification.userId, userId),
                isNull(schema.userNotification.toastedAt),
                isNull(schema.userNotification.readAt),
              ),
            )
            .returning({
              createdAt: schema.userNotification.createdAt,
              id: schema.userNotification.id,
              title: schema.userNotification.title,
            });
          const [latest] = claimed.sort(
            (a, b) =>
              b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id,
          );
          return {
            count: claimed.length,
            latest: latest ? { id: latest.id, title: latest.title } : null,
          };
        },
        { attributes: { clerkIdHash: hashLogIdentifier(clerkId) } },
      );
    },
  };
}
