import { type Database, schema } from "@package/database";
import { type Logger, loggerMessages } from "@package/logger";
import { formatTranslation, resolveLocale } from "@pocket-trash/localizations";
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { type Actor, hasPermission } from "../../authorization.js";
import { hashLogIdentifier } from "../../logging.js";
import type { AuditService } from "../audit/index.js";
import { notificationAudit } from "../audit/notifications.js";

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

/** Who a staff send reaches. */
export type StaffNotificationAudience =
  | {
      /** Send to the chosen accounts. */
      type: "users";
      /** Clerk IDs of the chosen accounts; IDs without an account are skipped. */
      clerkIds: readonly string[];
    }
  | {
      /** Send to every account that is not banned. */
      type: "everyone";
    };

/** A staff send from the admin page. */
export type StaffNotificationInput = {
  /** Staff member sending; needs `notifications.send`. */
  actor: Actor;
  /** Who receives the notification. */
  audience: StaffNotificationAudience;
  /** UUID the page creates once per message, so a retry adds nothing. */
  sendId: string;
  /** Plain-text title. */
  title: string;
  /** Markdown message. */
  message: string;
};

/** Most accounts one chosen-users send accepts. */
export const maxChosenRecipients = 100;

/** Pattern for the page-generated send ID. */
const sendIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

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
  /**
   * Sends a staff notification and records it in the audit log, both in one transaction.
   * A retried send ID creates nothing and writes no second audit event.
   *
   * @param input - Authorized actor, audience, send ID, and text.
   * @returns How many accounts have this send.
   * @throws When the actor lacks `notifications.send` or the input is invalid.
   * @rejects When persistence, auditing, or operation logging fails.
   */
  sendAsStaff(input: StaffNotificationInput): Promise<{
    /** Accounts that have this send, including from an earlier attempt. */
    recipientCount: number;
  }>;
};

/**
 * Makes user text show exactly as typed inside a Markdown message: escapes every ASCII
 * punctuation character and puts each typed line in its own paragraph, since the shared
 * renderer allows no line breaks. Indentation is dropped so no line becomes a code block.
 * Typed web addresses still render as working links.
 *
 * @param text - Text to show literally.
 * @returns Markdown that renders as the text.
 */
export function escapeMarkdown(text: string) {
  return text
    .split(/\r\n?|\n/u)
    .map((line) => line.trim().replace(/[!-/:-@[-`{-~]/gu, "\\$&"))
    .filter(Boolean)
    .join("\n\n");
}

/** Longest target name a notification shows, so the reason always fits. */
const approvalNameMaxLength = 200;

/** Database operations a caller's transaction offers for writing one notification. */
type NotificationTransaction = Pick<Database, "execute" | "select">;

/** Base key of a system notification's `.title` and `.message` text. */
export type NotificationTextKey =
  | `web.notifications.approval.${"product" | "collectionItem"}.${"approved" | "pending" | "rejected"}`
  | `web.notifications.feedback.${"approved" | "completed" | "denied" | "merged"}`;

/** One system notification written inside the action's transaction. */
export type UserNotificationInput = {
  /** Recipient's Clerk ID; `null` sends nothing. */
  recipientClerkId: string | null;
  /** Staff member acting, or `null` for a system event; acting on their own target sends nothing. */
  actorClerkId: string | null;
  /** Text to use, in the recipient's language. */
  key: NotificationTextKey;
  /** Message placeholder values; user text, shown escaped. */
  values: Record<string, string>;
  /** ID unique to this event, so a replay adds nothing. */
  sendId: string;
};

/**
 * Saves a notification for one user inside the action's transaction, in the user's saved
 * language or en-US. Callers keep placeholder values short enough that the escaped
 * message stays under the 5,000-character limit.
 *
 * @param tx - The action's transaction.
 * @param input - Recipient, actor, text, and send ID.
 * @returns The recipient's Clerk ID when a notification was saved, otherwise `null`.
 * @rejects When the lookup or insert fails, which rolls the action back.
 */
export async function notifyUser(
  tx: NotificationTransaction,
  input: UserNotificationInput,
): Promise<string | null> {
  if (!input.recipientClerkId || input.recipientClerkId === input.actorClerkId)
    return null;
  const [recipient] = await tx
    .select({ id: schema.user.id, locale: schema.userSettings.locale })
    .from(schema.user)
    .leftJoin(
      schema.userSettings,
      eq(schema.userSettings.userId, schema.user.id),
    )
    .where(eq(schema.user.clerkId, input.recipientClerkId))
    .limit(1);
  if (!recipient) return null;
  const locale = recipient.locale ? resolveLocale(recipient.locale) : "en-US";
  const title = formatTranslation(`${input.key}.title`, {}, locale);
  const message = formatTranslation(
    `${input.key}.message`,
    Object.fromEntries(
      Object.entries(input.values).map(([name, value]) => [
        name,
        escapeMarkdown(value),
      ]),
    ),
    locale,
  );
  const created = await tx.execute(sql`
    insert into user_notifications (user_id, send_id, title, message)
    values (${recipient.id}, ${input.sendId}, ${title}, ${message})
    on conflict (send_id, user_id) do nothing
    returning id
  `);
  return created.rows.length ? input.recipientClerkId : null;
}

/** Where an approval notification goes and why. */
export type ApprovalNotificationInput = {
  /** Owner's Clerk ID; `null` sends nothing. */
  ownerClerkId: string | null;
  /** Staff member deciding; deciding on their own target sends nothing. */
  actorClerkId: string;
  /** Kind of target, which picks the text. */
  target: "product" | "collectionItem";
  /** Target name, shown escaped. */
  name: string;
  /** Resulting approval status. */
  status: "approved" | "pending" | "rejected";
  /** Reason staff typed, shown escaped. */
  reason: string;
  /** ID unique to this decision, so a replay adds nothing. */
  sendId: string;
};

/**
 * Saves an approval notification for the owner inside the decision's transaction.
 *
 * @param tx - The decision's transaction.
 * @param input - Owner, decision, and text values.
 * @returns The owner's Clerk ID when a notification was saved, otherwise `null`.
 * @rejects When the lookup or insert fails, which rolls the decision back.
 */
export async function notifyApprovalDecision(
  tx: NotificationTransaction,
  input: ApprovalNotificationInput,
): Promise<string | null> {
  return await notifyUser(tx, {
    actorClerkId: input.actorClerkId,
    key: `web.notifications.approval.${input.target}.${input.status}`,
    recipientClerkId: input.ownerClerkId,
    sendId: input.sendId,
    // A 200-character name and a 1,000-character reason stay well under the 5,000 limit even escaped.
    values: {
      name: Array.from(input.name).slice(0, approvalNameMaxLength).join(""),
      reason: input.reason,
    },
  });
}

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
 * @param audit - Audit service for staff sends.
 * @returns Account-scoped notification operations.
 */
export function createNotificationsService(
  db: Database,
  logger: Logger,
  audit: AuditService,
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
    /** @inheritdoc */
    async sendAsStaff(input) {
      if (!hasPermission(input.actor, "notifications.send"))
        throw new Error("Notification sending is not allowed.");
      if (!sendIdPattern.test(input.sendId))
        throw new Error("Notification send ID must be a UUID.");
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
      const { audience } = input;
      if (
        audience.type === "users" &&
        (!audience.clerkIds.length ||
          audience.clerkIds.length > maxChosenRecipients)
      )
        throw new Error(
          `Choose 1 to ${maxChosenRecipients} notification recipients.`,
        );
      return await logger.operation(
        loggerMessages.database.notifications.sendAsStaff,
        async () =>
          await db.transaction(async (tx) => {
            // One INSERT ... SELECT, so even an everyone send has no parameter-count limit.
            const recipients =
              audience.type === "users"
                ? inArray(schema.user.clerkId, [...audience.clerkIds])
                : sql`not exists (
                    select 1 from user_ban
                    where user_ban.user_id = users.id
                      and user_ban.status in ('banned', 'pending_ban', 'pending_unban')
                  )`;
            const created = await tx.execute(sql`
              insert into user_notifications (user_id, send_id, title, message)
              select id, ${input.sendId}, ${title}, ${message} from users
              where ${recipients}
              on conflict (send_id, user_id) do nothing
              returning id
            `);
            const [total] = await tx
              .select({ value: count() })
              .from(schema.userNotification)
              .where(eq(schema.userNotification.sendId, input.sendId));
            const recipientCount = total?.value ?? 0;
            if (created.rows.length) {
              const [actorUser] = await tx
                .insert(schema.user)
                .values({ clerkId: input.actor.clerkId })
                .onConflictDoUpdate({
                  set: { clerkId: input.actor.clerkId },
                  target: schema.user.clerkId,
                })
                .returning({
                  id: schema.user.id,
                  username: schema.user.username,
                });
              if (!actorUser)
                throw new Error("Notification sender is missing.");
              await audit.write(tx, {
                actor: {
                  role: input.actor.role,
                  userId: actorUser.id,
                  username: actorUser.username,
                },
                authorization: {
                  permission: "notifications.send",
                  type: "permission",
                },
                data: {
                  audience: audience.type,
                  recipientCount,
                  sendId: input.sendId,
                },
                definition: notificationAudit.sent,
                occurredAt: new Date(),
                targetId: input.sendId,
              });
            }
            return { recipientCount };
          }),
        {
          attributes: {
            actorHash: hashLogIdentifier(input.actor.clerkId),
            audience: audience.type,
            sendIdHash: hashLogIdentifier(input.sendId),
          },
        },
      );
    },
  };
}
