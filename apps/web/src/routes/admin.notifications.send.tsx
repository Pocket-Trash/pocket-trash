import { formatTranslation } from "@pocket-trash/localizations";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { canSendNotifications } from "@/lib/admin-notifications";
import { AdminSendNotificationPage } from "@/pages/admin-send-notification-page";

/** Permission-gated administrator notification send route. */
export const Route = createFileRoute("/admin/notifications/send")({
  /**
   * Requires notification-send permission.
   *
   * @returns Completion when the requester is authorized.
   * @rejects When authorization cannot be checked or the requester lacks notification-send permission.
   */
  beforeLoad: async () => {
    if (!(await canSendNotifications())) throw notFound();
  },
  component: AdminSendNotificationPage,
  /**
   * Builds localized document metadata.
   *
   * @returns Localized document metadata.
   */
  head: () => ({
    meta: [{ title: formatTranslation("web.admin.notifications.send.title") }],
  }),
});
