import type { NotificationToastClaim } from "@package/services";
import { formatTranslation } from "@pocket-trash/localizations";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { useLocale } from "@/providers/locale-provider";

/** Sonner ID shared by every notification toast, so a new one replaces the old. */
const notificationToastId = "user-notifications";

/** Long enough to reach the toast by keyboard; sonner also pauses while it has focus. */
const notificationToastDuration = 20_000;

/**
 * Shows the toast for newly claimed notifications, or dismisses it when given `null`.
 *
 * @param claim - Claimed notifications, or `null` after the account changes.
 */
export function showNotificationToast(claim: NotificationToastClaim | null) {
  if (!claim?.count) {
    toast.dismiss(notificationToastId);
    return;
  }
  toast(<NotificationToastMessage claim={claim} />, {
    duration: notificationToastDuration,
    id: notificationToastId,
  });
}

/**
 * Links to one new notification by title, or to the notifications page with a count.
 *
 * @param props - Toast values.
 * @param props.claim - Notifications this tab claimed.
 * @returns The toast message.
 */
export function NotificationToastMessage({
  claim,
}: {
  /** Notifications this tab claimed. */
  claim: NotificationToastClaim;
}) {
  const { locale } = useLocale();
  const latest = claim.count === 1 ? claim.latest : null;
  return (
    <Link
      className="font-medium underline-offset-4 hover:underline"
      hash={latest ? `notification-${latest.id}` : undefined}
      to="/user/notifications"
    >
      {latest
        ? formatTranslation(
            "web.notifications.toast.one",
            { title: latest.title },
            locale,
          )
        : formatTranslation(
            "web.notifications.toast.many",
            { count: claim.count },
            locale,
          )}
    </Link>
  );
}
