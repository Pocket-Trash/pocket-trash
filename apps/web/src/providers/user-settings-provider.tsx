import { useAuth } from "@clerk/tanstack-react-start";
import { useContext, useEffect } from "react";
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
 * Connects the app-root notifications store to the signed-in Clerk account.
 *
 * @returns No UI.
 */
export function NotificationsProvider() {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const store = useContext(NotificationsContext);
  useEffect(() => {
    if (!isLoaded || !store) return;
    return store.connect(isSignedIn && userId ? userId : null);
  }, [isLoaded, isSignedIn, userId, store]);
  return null;
}
