import { createFileRoute } from "@tanstack/react-router";
import { UserApiKeysPage } from "@/pages/user-api-keys-page";

/**
 * Shows the current user's Clerk API keys.
 */
export const Route = createFileRoute("/user/api-keys")({
  component: UserApiKeysPage,
  staticData: { reloadOnLocaleChange: true },
});
