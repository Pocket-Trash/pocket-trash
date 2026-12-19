import type { Logger } from "@package/logger";
import { loggerMessages } from "@package/logger";
import type { StaffNotificationAudience } from "@package/services";

/** How long the web server waits for the API push before giving up. */
export const pushTimeoutMs = 2_000;

/** Server inputs for one push. */
export type NotificationPushOptions = {
  /** API base URL. */
  apiUrl: string;
  /** Shared push secret; without it the push is skipped. */
  secret: string | undefined;
  /** Logger for a failed push. */
  logger: Pick<Logger, "warn">;
  /** Fetch implementation. */
  fetcher?: typeof fetch;
};

/**
 * Tells the audience's open tabs to refetch, after the notifications are stored.
 * A failed push only delays delivery to the next load, so it is logged and never thrown.
 *
 * @param audience - Who got the notification.
 * @param options - API URL, secret, logger, and fetch.
 * @returns Completion after the push or its failure is logged.
 */
export async function pushNotificationRefetch(
  audience: StaffNotificationAudience,
  { apiUrl, fetcher = fetch, logger, secret }: NotificationPushOptions,
): Promise<void> {
  if (!secret) {
    // Without the secret, live updates are off; say so instead of failing quietly.
    logger.warn(loggerMessages.web.notificationsPushSkipped, {
      attributes: { audience: audience.type },
    });
    return;
  }
  try {
    const response = await fetcher(
      `${apiUrl.replace(/\/+$/u, "")}/api/v0/notifications/push`,
      {
        body: JSON.stringify(
          audience.type === "everyone"
            ? { type: "everyone" }
            : { clerkIds: [...audience.clerkIds], type: "users" },
        ),
        headers: {
          authorization: `Bearer ${secret}`,
          "content-type": "application/json",
        },
        method: "POST",
        signal: AbortSignal.timeout(pushTimeoutMs),
      },
    );
    if (!response.ok)
      throw new Error(`Notification push returned ${response.status}.`);
  } catch (error: unknown) {
    logger.warn(loggerMessages.web.notificationsPushFailed, {
      attributes: { audience: audience.type },
      error,
    });
  }
}

/**
 * Tells one user's open tabs to refetch, after the action that notified them commits.
 *
 * @param clerkId - User the action notified, or `null` when it notified nobody.
 * @returns When the push finishes or fails; it never rejects.
 */
export async function pushUserRefetch(clerkId: string | null) {
  if (!clerkId) return;
  try {
    const [{ s }, { serverEnv }, { clientEnv }] = await Promise.all([
      import("@/lib/services"),
      import("@/env/server"),
      import("@/env/client"),
    ]);
    await pushNotificationRefetch(
      { clerkIds: [clerkId], type: "users" },
      {
        apiUrl: clientEnv.VITE_API_URL,
        logger: s.logger,
        secret: serverEnv.NOTIFICATION_PUSH_SECRET,
      },
    );
  } catch {
    // The action already committed; the user still sees it on their next load.
  }
}
