import { loggerMessages } from "@package/logger";
import { atom } from "nanostores";
import { createContext } from "react";
import { logger } from "./logger";
import {
  getUnreadNotificationCount,
  markNotificationsRead,
} from "./notifications";

/**
 * Creates the app-root owner of the signed-in user's unread notification count.
 *
 * @returns The count store and its account and page operations.
 */
export function createNotificationsStore() {
  /** Unread count, or `null` while unknown or signed out. */
  const unreadCount = atom<number | null>(null);
  let epoch = 0;

  /**
   * Loads the count for a newly connected account and drops results for older ones.
   *
   * @param accountId - Signed-in Clerk ID, or `null` when signed out.
   * @returns Cleanup that ignores the in-flight load.
   */
  function connect(accountId: string | null) {
    const generation = ++epoch;
    unreadCount.set(null);
    if (accountId)
      void getUnreadNotificationCount()
        .then((count) => {
          if (generation === epoch) unreadCount.set(count);
        })
        .catch((error: unknown) =>
          logger.warn(loggerMessages.web.notificationsCountFailed, { error }),
        );
    return () => {
      epoch++;
    };
  }

  /**
   * Marks a page's unread notifications read the first time the tab is visible.
   * A hidden tab marks nothing until it becomes visible.
   *
   * @param ids - Unread notification IDs shown on the page.
   * @returns Cleanup that stops waiting for visibility.
   */
  function watchViewed(ids: readonly number[]) {
    if (!ids.length) return () => {};
    const generation = epoch;
    /** Sends the mark-read request once the document is visible. */
    const mark = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", mark);
      void markNotificationsRead({ data: { ids: [...ids] } })
        .then((count) => {
          if (generation === epoch && count !== null) unreadCount.set(count);
        })
        .catch((error: unknown) =>
          logger.warn(loggerMessages.web.notificationsMarkReadFailed, {
            error,
          }),
        );
    };
    document.addEventListener("visibilitychange", mark);
    mark();
    return () => document.removeEventListener("visibilitychange", mark);
  }

  return { connect, unreadCount, watchViewed };
}

/** App-root unread-count owner. */
export type NotificationsStore = ReturnType<typeof createNotificationsStore>;

/** Provides the app-root notifications store; `null` outside the app providers. */
export const NotificationsContext = createContext<NotificationsStore | null>(
  null,
);
