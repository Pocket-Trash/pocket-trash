import { ClerkLoaded, ClerkLoading } from "@clerk/tanstack-react-start";
import {
  UserProfileAPIKeysPanel,
  UserProfileProvider,
} from "@clerk/ui/experimental";
import {
  formatTranslation,
  type TranslationKey,
} from "@pocket-trash/localizations";
import { Link } from "@tanstack/react-router";
import { UserPageShell } from "@/components/user-page-shell";
import { UserProfileSkeleton } from "@/pages/user-account-page";
import { useLocale } from "@/providers/locale-provider";

/**
 * Renders Clerk's API keys panel with a note on what a key can do.
 *
 * @returns The user API keys page.
 */
export function UserApiKeysPage() {
  const { locale } = useLocale();
  /**
   * Formats localized API keys copy.
   *
   * @param key - Translation key.
   * @returns The localized message.
   */
  const t = (key: TranslationKey) => formatTranslation(key, {}, locale);

  return (
    <UserPageShell section="api-keys" title={t("web.navigation.apiKeys")}>
      <div className="mb-6 flex max-w-4xl flex-col gap-2 text-sm">
        <p>{t("web.page.apiKeys.note")}</p>
        <Link
          className="w-fit font-medium text-primary underline-offset-4 hover:underline"
          params={{ slug: "using-the-api" }}
          to="/help/$slug"
        >
          {t("web.page.apiKeys.help")}
        </Link>
      </div>
      <ClerkLoading>
        <UserProfileSkeleton />
      </ClerkLoading>
      <ClerkLoaded>
        <UserProfileProvider>
          <UserProfileAPIKeysPanel />
        </UserProfileProvider>
      </ClerkLoaded>
    </UserPageShell>
  );
}
