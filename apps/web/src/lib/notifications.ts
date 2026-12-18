import type {
  NotificationPage,
  NotificationToastClaim,
} from "@package/services";
import { createServerFn } from "@tanstack/react-start";
import { activeAuth as auth } from "@/lib/auth";

/** Most IDs one mark-read request accepts: one page, as `notificationPageSize` in services. */
const maxIdsPerRequest = 20;

/** Notifications page loaded for the account that authorized the request. */
export type NotificationsSnapshot = NotificationPage & {
  /** Account that authorized this result; other accounts must not render it. */
  actorId: string;
};

/** Request for one page of notifications. */
export type NotificationsPageRequest = {
  /** One-based page number. */
  page: number;
};

/** Request to mark viewed notifications read. */
export type MarkNotificationsReadRequest = {
  /** Notification IDs shown to the user. */
  ids: number[];
};

/**
 * Validates a one-based page number from an untrusted request.
 *
 * @param input - Untrusted request payload.
 * @returns The page request.
 * @throws When the page is not a positive safe integer.
 */
export function parseNotificationsPage(
  input: unknown,
): NotificationsPageRequest {
  const page = (input as Partial<Record<"page", unknown>> | null)?.page;
  if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1)
    throw new Error("Notification page must be a positive integer.");
  return { page };
}

/**
 * Validates the notification IDs a page reports as viewed.
 *
 * @param input - Untrusted request payload.
 * @returns At most one page of positive integer IDs.
 * @throws When the IDs are missing, too many, or not positive safe integers.
 */
export function parseNotificationIds(
  input: unknown,
): MarkNotificationsReadRequest {
  const ids = (input as Partial<Record<"ids", unknown>> | null)?.ids;
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > maxIdsPerRequest ||
    !ids.every((id) => Number.isSafeInteger(id) && id > 0)
  )
    throw new Error("Notification IDs must be one page of positive integers.");
  return { ids };
}

/** Counts the signed-in user's unread notifications.
 *
 * @returns The unread count, or `null` for an anonymous request.
 * @rejects When authentication or the lookup fails.
 */
export const getUnreadNotificationCount = createServerFn({
  method: "GET",
}).handler(async (): Promise<number | null> => {
  const { isAuthenticated, userId } = await auth();
  if (!isAuthenticated || !userId) return null;
  const { s } = await import("@/lib/services");
  return await s.db.notifications.countUnreadForClerkId(userId);
});

/** Loads one page of the signed-in user's notifications, newest first.
 *
 * @returns The page with the account that authorized it.
 * @rejects When the request is anonymous, the page is invalid, or the lookup fails.
 */
export const loadNotificationsPage = createServerFn({ method: "GET" })
  .validator(parseNotificationsPage)
  .handler(async ({ data }): Promise<NotificationsSnapshot> => {
    const { isAuthenticated, userId } = await auth();
    if (!isAuthenticated || !userId)
      throw new Error("Sign in to read notifications.");
    const { s } = await import("@/lib/services");
    return {
      actorId: userId,
      ...(await s.db.notifications.listForClerkId(userId, data.page)),
    };
  });

/** Marks the signed-in user's viewed notifications read; other users' IDs are ignored.
 *
 * @returns The remaining unread count, or `null` for an anonymous request.
 * @rejects When validation, authentication, or the update fails.
 */
export const markNotificationsRead = createServerFn({ method: "POST" })
  .validator(parseNotificationIds)
  .handler(async ({ data }): Promise<number | null> => {
    const { isAuthenticated, userId } = await auth();
    if (!isAuthenticated || !userId) return null;
    const { s } = await import("@/lib/services");
    return await s.db.notifications.markReadForClerkId(userId, data.ids);
  });

/** Claims the signed-in user's new notifications for one toast.
 *
 * @returns What this request claimed, or `null` for an anonymous request.
 * @rejects When authentication or the update fails.
 */
export const claimNotificationToasts = createServerFn({
  method: "POST",
}).handler(async (): Promise<NotificationToastClaim | null> => {
  const { isAuthenticated, userId } = await auth();
  if (!isAuthenticated || !userId) return null;
  const { s } = await import("@/lib/services");
  return await s.db.notifications.claimToastsForClerkId(userId);
});
