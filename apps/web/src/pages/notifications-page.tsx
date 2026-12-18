import { useAuth } from "@clerk/tanstack-react-start";
import { formatTranslation } from "@pocket-trash/localizations";
import { Link } from "@tanstack/react-router";
import { useCallback, useContext, useSyncExternalStore } from "react";
import { MarkdownContent } from "@/components/markdown-content";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { UserPageShell } from "@/components/user-page-shell";
import type { NotificationsSnapshot } from "@/lib/notifications";
import { NotificationsContext } from "@/lib/notifications-store";
import { useLocale } from "@/providers/locale-provider";

/**
 * Subscribes to a value that never changes after hydration.
 *
 * @returns Cleanup that does nothing.
 */
const subscribeNever = () => () => {};

/**
 * Renders the notifications page only for the account that loaded it.
 *
 * @param props - Notifications page loaded for one account.
 * @returns The notifications page, or nothing after an account switch.
 */
export function NotificationsPage(props: NotificationsSnapshot) {
  const { userId } = useAuth();
  if (props.actorId !== userId) return null;
  return <NotificationsPageContent {...props} />;
}

/**
 * Lists one page of notifications and marks its unread ones read once the tab is visible.
 *
 * @param props - Notifications page data.
 * @returns The notifications list with pagination.
 */
export function NotificationsPageContent({
  items,
  page,
  pageCount,
}: Omit<NotificationsSnapshot, "actorId">) {
  const { locale } = useLocale();
  const store = useContext(NotificationsContext);
  const unreadKey = items
    .filter((item) => !item.read)
    .map((item) => item.id)
    .join(",");
  useSyncExternalStore(
    useCallback(
      () =>
        store?.watchViewed(unreadKey ? unreadKey.split(",").map(Number) : []) ??
        (() => {}),
      [store, unreadKey],
    ),
    () => 0,
    () => 0,
  );
  /**
   * Formats a notifications-page translation for the active locale.
   *
   * @param key - Localization key under `web.notifications`.
   * @param values - Placeholder values.
   * @returns The localized text.
   */
  const t = (
    key: Parameters<typeof formatTranslation>[0],
    values: Record<string, string | number> = {},
  ) => formatTranslation(key, values, locale);
  // The server renders in UTC; switching to local time after hydration avoids a text mismatch.
  const hydrated = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  const dates = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: hydrated ? undefined : "UTC",
  });

  return (
    <UserPageShell
      contentClassName="p-0"
      section="notifications"
      title={t("web.notifications.title")}
    >
      <main className="mx-auto grid w-full max-w-4xl gap-4 px-4 py-8 md:px-6">
        <p className="m-0 text-sm text-muted-foreground">
          {t("web.notifications.description")}
        </p>
        {items.length === 0 ? (
          <p className="m-0 rounded-lg border border-dashed border-border p-12 text-center text-sm text-muted-foreground">
            {t("web.notifications.empty")}
          </p>
        ) : (
          <ol className="m-0 grid list-none gap-3 p-0">
            {items.map((item) => (
              <li
                className="grid scroll-mt-20 gap-2 rounded-xl border border-border bg-card p-4"
                id={`notification-${item.id}`}
                key={item.id}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="m-0 text-base font-semibold">{item.title}</h2>
                  {item.read ? null : (
                    <Badge variant="secondary">
                      {t("web.notifications.unread")}
                    </Badge>
                  )}
                </div>
                <time
                  className="text-xs text-muted-foreground"
                  dateTime={item.createdAt}
                >
                  {t("web.notifications.sentAt", {
                    date: dates.format(new Date(item.createdAt)),
                  })}
                </time>
                <MarkdownContent markdown={item.message} />
              </li>
            ))}
          </ol>
        )}
        {pageCount > 1 ? (
          <nav
            aria-label={t("web.notifications.pagination.label")}
            className="flex items-center justify-between gap-3"
          >
            <PageLink
              label={t("web.notifications.pagination.previousPage")}
              page={page > 1 ? page - 1 : null}
            />
            <span className="text-sm text-muted-foreground">
              {t("web.notifications.pagination.pageStatus", {
                page,
                pageCount,
              })}
            </span>
            <PageLink
              label={t("web.notifications.pagination.nextPage")}
              page={page < pageCount ? page + 1 : null}
            />
          </nav>
        ) : null}
      </main>
    </UserPageShell>
  );
}

/**
 * Links to another notifications page, or shows a disabled button when there is none.
 *
 * @param props - Link values.
 * @param props.label - Visible link text.
 * @param props.page - Target page, or `null` when it does not exist.
 * @returns The page link or disabled button.
 */
function PageLink({
  label,
  page,
}: {
  /** Visible link text. */
  label: string;
  /** Target page, or `null` when it does not exist. */
  page: number | null;
}) {
  if (page === null)
    return (
      <Button disabled variant="outline">
        {label}
      </Button>
    );
  return (
    <Button
      nativeButton={false}
      render={
        <Link search={page > 1 ? { page } : {}} to="/user/notifications" />
      }
      variant="outline"
    >
      {label}
    </Button>
  );
}
