import { useAuth } from "@clerk/tanstack-react-start";
import { useRouter } from "@tanstack/react-router";
import { useContext, useEffect } from "react";
import { clientEnv } from "@/env/client";
import { connectNotificationsLive, liveUrl } from "@/lib/notifications-live";
import { NotificationsContext } from "@/lib/notifications-store";
import { useUserSettingsStore } from "@/lib/user-settings-store";

/**
 * Adapts Clerk identity to the isolated preference owner.
 *
 * @returns No UI.
 * @throws When used outside LocaleProvider.
 */
export function UserSettingsProvider() {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const store = useUserSettingsStore();
  useEffect(() => {
    if (!isLoaded) return;
    return store.connect(isSignedIn && userId ? userId : null);
  }, [isLoaded, isSignedIn, userId, store]);
  return null;
}

/**
 * Connects the app-root notifications store to the signed-in Clerk account, and keeps a live
 * connection that tells the tab when to refetch. Sign-out and account switches close it.
 *
 * @returns No UI.
 */
export function NotificationsProvider() {
  const { getToken, isLoaded, isSignedIn, userId } = useAuth();
  const router = useRouter();
  const store = useContext(NotificationsContext);
  useEffect(() => {
    if (isLoaded) store?.connect(isSignedIn && userId ? userId : null);
  }, [isLoaded, isSignedIn, userId, store]);
  useEffect(() => {
    if (!isLoaded || !isSignedIn || !userId || !store) return;
    return connectNotificationsLive({
      /**
       * Gets a fresh Clerk session token.
       *
       * @returns The token, or `null` when signed out.
       */
      getToken: () => getToken(),
      /** Refreshes the count and toast, and reloads an open notifications page. */
      onRefetch: () => {
        store.refresh();
        // invalidate() reloads every current route, so call it only on the notifications page.
        if (
          router.state.matches.some(
            (match) => match.routeId === "/user/notifications",
          )
        )
          void router.invalidate({
            /**
             * Selects the notifications page match.
             *
             * @param match - Route match.
             * @returns Whether it is the notifications page.
             */
            filter: (match) => match.routeId === "/user/notifications",
          });
      },
      url: liveUrl(clientEnv.VITE_API_URL),
    });
  }, [getToken, isLoaded, isSignedIn, router, store, userId]);
  return null;
}
