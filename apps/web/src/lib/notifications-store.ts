import { loggerMessages } from "@package/logger";
import type { NotificationToastClaim } from "@package/services";
import { atom } from "nanostores";
import { createContext } from "react";
import { logger } from "./logger";
import {
  claimNotificationToasts,
  getUnreadNotificationCount,
  markNotificationsRead,
} from "./notifications";

/** Options for the app-root notifications store. */
export type NotificationsStoreOptions = {
  /**
   * Shows a claimed toast, or dismisses the shown one when given `null`.
   *
   * @param claim - Notifications this tab claimed, or `null` after an account change.
   */
  onToast?(claim: NotificationToastClaim | null): void;
};

/**
 * One notification request and what to do with its answer.
 *
 * @template T - Answer type.
 */
type QueuedRequest<T> = {
  /**
   * Sends the request for the current account.
   *
   * @returns The request's answer.
   */
  load(): Promise<T>;
  /**
   * Applies the answer when the account has not changed.
   *
   * @param value - The request's answer.
   */
  apply(value: T): void;
  /** Log message used when the request fails. */
  failure: string;
};

/**
 * Creates the app-root owner of the signed-in user's unread count and new-notification toast.
 *
 * @param options - Store callbacks.
 * @returns The count store and its account and page operations.
 */
export function createNotificationsStore({
  onToast,
}: NotificationsStoreOptions = {}) {
  /** Unread count, or `null` while unknown or signed out. */
  const unreadCount = atom<number | null>(null);
  let account: string | null | undefined;
  let generation = 0;
  let queue = Promise.resolve();
  /** Stops waiting to claim a toast for the current account. */
  let stopClaim = () => {};

  /**
   * Runs notification requests one at a time, so an older read never lands after a newer
   * write, and drops answers that started before an account switch.
   *
   * @template T - Answer type.
   * @param request - Request, answer handler, and failure message.
   * @returns Nothing; the answer reaches `request.apply`.
   */
  function enqueue<T>({ apply, failure, load }: QueuedRequest<T>) {
    const started = generation;
    queue = queue.then(async () => {
      if (started !== generation) return;
      try {
        const value = await load();
        if (started === generation) apply(value);
      } catch (error: unknown) {
        logger.warn(failure, { error });
      }
    });
  }

  /**
   * Sets the unread count from a request's answer.
   *
   * @param count - Unread count, or `null` for an anonymous request.
   */
  function setCount(count: number | null) {
    if (count !== null) unreadCount.set(count);
  }

  /**
   * Runs a callback the first time the tab is visible, now or later.
   *
   * @param run - Callback to run once.
   * @returns Cleanup that stops waiting.
   */
  function whenVisible(run: () => void) {
    /** Runs the callback once the document is visible. */
    const check = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", check);
      run();
    };
    document.addEventListener("visibilitychange", check);
    check();
    return () => document.removeEventListener("visibilitychange", check);
  }

  /**
   * Follows the signed-in account. On a change it refreshes the count and toast.
   *
   * @param accountId - Signed-in Clerk ID, or `null` when signed out.
   */
  function connect(accountId: string | null) {
    if (accountId === account) return;
    stopClaim();
    stopClaim = () => {};
    // The first account keeps requests a server-rendered page already started for it.
    if (account !== undefined) {
      generation++;
      unreadCount.set(null);
      onToast?.(null);
    }
    account = accountId;
    refresh();
  }

  /**
   * Reloads the unread count now and, once the tab is visible, claims new notifications for
   * one toast. Does nothing while signed out.
   */
  function refresh() {
    if (!account) return;
    stopClaim();
    enqueue({
      apply: setCount,
      failure: loggerMessages.web.notificationsCountFailed,
      load: getUnreadNotificationCount,
    });
    stopClaim = whenVisible(() =>
      enqueue({
        /**
         * Shows the toast when this tab claimed anything.
         *
         * @param claim - What this tab claimed, or `null` when anonymous.
         */
        apply: (claim) => {
          if (claim?.count) onToast?.(claim);
        },
        failure: loggerMessages.web.notificationsToastClaimFailed,
        load: claimNotificationToasts,
      }),
    );
  }

  /**
   * Marks a page's unread notifications read the first time the tab is visible, then
   * dismisses any new-notification toast. A hidden tab marks nothing until it becomes visible.
   *
   * @param ids - Unread notification IDs shown on the page.
   * @returns Cleanup that stops waiting for visibility.
   */
  function watchViewed(ids: readonly number[]) {
    if (!ids.length) return () => {};
    return whenVisible(() =>
      enqueue({
        /**
         * Updates the count and dismisses the toast, since the user is now reading notifications.
         *
         * @param count - Remaining unread count, or `null` when anonymous.
         */
        apply: (count) => {
          setCount(count);
          onToast?.(null);
        },
        failure: loggerMessages.web.notificationsMarkReadFailed,
        /**
         * Marks this page's unread notifications read.
         *
         * @returns The remaining unread count.
         */
        load: () => markNotificationsRead({ data: { ids: [...ids] } }),
      }),
    );
  }

  return { connect, refresh, unreadCount, watchViewed };
}

/** App-root unread-count owner. */
export type NotificationsStore = ReturnType<typeof createNotificationsStore>;

/** Provides the app-root notifications store; `null` outside the app providers. */
export const NotificationsContext = createContext<NotificationsStore | null>(
  null,
);
