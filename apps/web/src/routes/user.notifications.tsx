import { formatTranslation } from "@pocket-trash/localizations";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { loadNotificationsPage } from "@/lib/notifications";
import { NotificationsPage } from "@/pages/notifications-page";

/**
 * Lists the signed-in user's notifications, a page at a time.
 */
export const Route = createFileRoute("/user/notifications")({
  /**
   * Keeps a valid one-based page number and drops anything else.
   *
   * @param search - Raw search parameters.
   * @returns The page to show; omitted means the first page.
   */
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    /** One-based page past the first; omitted for the first page. */
    page?: number;
  } => {
    const page = Number(search.page);
    return Number.isSafeInteger(page) && page > 1 ? { page } : {};
  },
  /**
   * Selects the page number that keys the loader.
   *
   * @param context - Validated search context.
   * @param context.search - Validated page search.
   * @returns Loader dependencies.
   */
  loaderDeps: ({ search }) => ({ page: search.page ?? 1 }),
  /**
   * Loads the requested page for the signed-in account.
   *
   * @param input - Route loader context.
   * @returns The notifications page with the account that authorized it.
   * @throws Redirect to the last page when the requested page is past the end.
   * @rejects When the user is signed out or the lookup fails.
   */
  loader: async ({ deps }) => {
    const snapshot = await loadNotificationsPage({ data: deps });
    if (deps.page > snapshot.pageCount)
      throw redirect({
        search: snapshot.pageCount > 1 ? { page: snapshot.pageCount } : {},
        to: "/user/notifications",
      });
    return snapshot;
  },
  component: NotificationsRoute,
  /**
   * Builds document metadata for the notifications route.
   *
   * @returns Metadata emitted for the route.
   */
  head: () => ({
    meta: [{ title: formatTranslation("web.notifications.title") }],
  }),
});

/**
 * Renders the notifications route content.
 *
 * @returns The rendered route UI.
 */
function NotificationsRoute() {
  return <NotificationsPage {...Route.useLoaderData()} />;
}
