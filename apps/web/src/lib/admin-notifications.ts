import type { StaffNotificationAudience } from "@package/services";
import { hasPermission } from "@package/services/authorization";
import { createServerFn } from "@tanstack/react-start";
import { getActor, requirePermission } from "@/lib/authorization";
import { localizedServerError } from "@/lib/server-errors";

/** Most accounts one chosen-users send accepts, matching `maxChosenRecipients` in services. */
export const maxNotificationRecipients = 100;

/** A validated staff send from the admin page. */
export type StaffNotificationRequest = {
  /** Who receives the notification. */
  audience: StaffNotificationAudience;
  /** UUID the page creates once per message. */
  sendId: string;
  /** Plain-text title. */
  title: string;
  /** Markdown message. */
  message: string;
};

/** Pattern for the page-generated send ID. */
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/**
 * Validates a staff send from an untrusted request.
 *
 * @param input - Untrusted request payload.
 * @returns The send request.
 * @throws When any field is missing or malformed.
 */
export function parseStaffNotificationRequest(
  input: unknown,
): StaffNotificationRequest {
  const value = (input ?? {}) as Partial<Record<string, unknown>>;
  const audience = (value.audience ?? {}) as Partial<Record<string, unknown>>;
  const { message, sendId, title } = value;
  if (
    typeof sendId !== "string" ||
    !uuidPattern.test(sendId) ||
    typeof title !== "string" ||
    typeof message !== "string"
  )
    throw new Error("Invalid notification send.");
  if (audience.type === "everyone")
    return { audience: { type: "everyone" }, message, sendId, title };
  const { clerkIds } = audience;
  if (
    audience.type !== "users" ||
    !Array.isArray(clerkIds) ||
    clerkIds.length < 1 ||
    clerkIds.length > maxNotificationRecipients ||
    !clerkIds.every((id) => typeof id === "string" && id.length > 0)
  )
    throw new Error("Invalid notification recipients.");
  return {
    audience: { clerkIds: [...new Set(clerkIds as string[])], type: "users" },
    message,
    sendId,
    title,
  };
}

/** Reports whether the signed-in staff member can send notifications. */
export const canSendNotifications = createServerFn().handler(async () => {
  return hasPermission(await getActor(), "notifications.send");
});

/**
 * Sends a staff notification, then tells the recipients' open tabs to refetch.
 * Editors and users are refused before any write.
 *
 * @returns How many accounts have this send, including from an earlier attempt.
 * @rejects When the requester lacks `notifications.send`, validation fails, or the send fails.
 */
export const sendStaffNotification = createServerFn({ method: "POST" })
  .validator(parseStaffNotificationRequest)
  .handler(async ({ data }): Promise<number> => {
    const actor = await requirePermission("notifications.send");
    const [{ s }, { serverEnv }, { clientEnv }, { pushNotificationRefetch }] =
      await Promise.all([
        import("@/lib/services"),
        import("@/env/server"),
        import("@/env/client"),
        import("@/lib/notifications-push"),
      ]);
    let recipientCount: number;
    try {
      ({ recipientCount } = await s.db.notifications.sendAsStaff({
        ...data,
        actor,
      }));
    } catch {
      throw localizedServerError("web.admin.notifications.send.failure");
    }
    // After the commit, so a tab that refetches finds the new rows.
    await pushNotificationRefetch(data.audience, {
      apiUrl: clientEnv.VITE_API_URL,
      logger: s.logger,
      secret: serverEnv.NOTIFICATION_PUSH_SECRET,
    });
    return recipientCount;
  });
