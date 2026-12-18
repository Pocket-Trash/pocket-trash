import { faBell } from "@awesome.me/kit-64c2f1f813/icons/classic/light";
import { useAuth } from "@clerk/tanstack-react-start";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useStore } from "@nanostores/react";
import { formatTranslation } from "@pocket-trash/localizations";
import { Link } from "@tanstack/react-router";
import { atom } from "nanostores";
import { useContext } from "react";
import { Button } from "@/components/ui/button";
import { NotificationsContext } from "@/lib/notifications-store";
import { useLocale } from "@/providers/locale-provider";

/** Stand-in count source when no notifications store is provided. */
const unknownCount = atom<number | null>(null);

/**
 * Shows the bell link for signed-in users, with the unread count from the app-root store.
 *
 * @returns The bell link, or nothing for signed-out visitors.
 */
export function NotificationBell() {
  const { isSignedIn } = useAuth();
  const store = useContext(NotificationsContext);
  const count = useStore(store?.unreadCount ?? unknownCount);
  return isSignedIn ? <NotificationBellLink count={count} /> : null;
}

/**
 * Links to the notifications page and shows the unread count.
 *
 * @param props - Bell display values.
 * @param props.count - Unread notifications, or `null` while unknown.
 * @returns The bell link.
 */
export function NotificationBellLink({
  count,
}: {
  /** Unread notifications, or `null` while unknown. */
  count: number | null;
}) {
  const { locale } = useLocale();
  const label =
    count !== null
      ? formatTranslation("web.notifications.bellLabel", { count }, locale)
      : formatTranslation("web.navigation.notifications", {}, locale);
  return (
    <Button
      aria-label={label}
      className="relative rounded-full"
      nativeButton={false}
      render={<Link to="/user/notifications" />}
      size="icon"
      variant="ghost"
    >
      <FontAwesomeIcon aria-hidden="true" icon={faBell} />
      {count ? (
        <span
          aria-hidden="true"
          className="absolute -top-1 -right-1 min-w-5 rounded-full bg-primary px-1 text-center text-xs leading-5 font-semibold text-primary-foreground"
        >
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Button>
  );
}
