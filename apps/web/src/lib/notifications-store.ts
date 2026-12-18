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
  let account: string | null | undefined;
  let generation = 0;
  let queue = Promise.resolve();

  /**
   * Runs count-bearing requests one at a time, so an older read never lands after a newer
   * mark-read, and drops answers that started before an account switch.
   *
   * @param load - Request that returns the account's unread count, or `null` when anonymous.
   * @param failure - Log message used when the request fails.
   * @returns Nothing; the result lands in {@link unreadCount}.
   */
  function enqueue(load: () => Promise<number | null>, failure: string) {
    const started = generation;
    queue = queue.then(async () => {
      if (started !== generation) return;
      try {
        const count = await load();
        if (started === generation && count !== null) unreadCount.set(count);
      } catch (error: unknown) {
        logger.warn(failure, { error });
      }
    });
  }

  /**
   * Follows the signed-in account and loads its count when it changes.
   *
   * @param accountId - Signed-in Clerk ID, or `null` when signed out.
   */
  function connect(accountId: string | null) {
    if (accountId === account) return;
    // The first account keeps requests a server-rendered page already started for it.
    if (account !== undefined) {
      generation++;
      unreadCount.set(null);
    }
    account = accountId;
    if (accountId)
      enqueue(
        getUnreadNotificationCount,
        loggerMessages.web.notificationsCountFailed,
      );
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
    /** Sends the mark-read request once the document is visible. */
    const mark = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", mark);
      enqueue(
        () => markNotificationsRead({ data: { ids: [...ids] } }),
        loggerMessages.web.notificationsMarkReadFailed,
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
