import type { UpsertUserSettingsInput } from "@package/services";
import {
  toUserSettingsPreferences,
  userSettingsPatchSchema,
} from "@package/services/user-settings-input";
import {
  formatTranslation,
  type SupportedLocale,
  type TranslationKey,
} from "@pocket-trash/localizations";
import { createServerFn } from "@tanstack/react-start";
import { activeAuth as auth } from "@/lib/auth";
import type { CurrencyCode, MeasurementSystem } from "@/lib/pen-formatters";
import type { ThemeMode } from "@/lib/theme";

/** Fully resolved preferences used by the web client. */
export type UserSettingsPreferences = UpsertUserSettingsInput & {
  /** Preferred ISO currency code. */
  currencyCode: CurrencyCode;
  /** App-wide system used for secondary measurement displays. */
  measurementSystem: MeasurementSystem;
  /** Explicit supported locale, or `null` for automatic selection. */
  locale: SupportedLocale | null;
  /** Preferred light, dark, or system theme. */
  theme: ThemeMode;
};

/** Validated preference fields that may participate in an update. */
export type UserSettingsPatch = Partial<UserSettingsPreferences>;

/** Current preference values and whether they were persisted. */
export type UserSettingsState = {
  /** Whether the user has saved a settings record. */
  hasSavedSettings: boolean;
  /** Resolved preferences, including defaults when no record exists. */
  settings: UserSettingsPreferences;
};

/** Default preferences for users without saved settings. */
export const defaultUserSettings: UserSettingsPreferences = {
  currencyCode: "USD",
  isProfilePublic: false,
  locale: null,
  measurementSystem: "metric",
  publishTrends: false,
  theme: "system",
};

/** Browser storage key for local user-setting state. */
export const userSettingsStorageKey = "pocket-trash.settings";

/** Returns resolved settings for the current user, or `null` when signed out.
 *
 * @returns Saved or default settings, or `null` for an anonymous request.
 * @rejects When authentication, service loading, or settings lookup fails.
 */
export const getCurrentUserSettingsState = createServerFn({
  method: "GET",
}).handler(async (): Promise<UserSettingsState | null> => {
  const { isAuthenticated, userId } = await auth();

  if (!isAuthenticated || !userId) {
    return null;
  }

  const { s } = await import("@/lib/services");
  const settings = await s.db.userSettings.getByClerkId(userId);

  return {
    hasSavedSettings: Boolean(settings),
    settings: toUserSettingsPreferences(settings ?? defaultUserSettings),
  };
});

/** Patches persisted settings, returning `null` when the request is signed out.
 *
 * @returns The updated resolved settings, or `null` for an anonymous request.
 * @rejects When validation, authentication, service loading, or persistence fails.
 */
export const patchCurrentUserSettings = createServerFn({ method: "POST" })
  .validator(parseUserSettingsPatch)
  .handler(async ({ data }): Promise<UserSettingsPreferences | null> => {
    const { isAuthenticated, userId } = await auth();

    if (!isAuthenticated || !userId) {
      return null;
    }

    const { s } = await import("@/lib/services");
    const settings = await s.db.userSettings.patchForClerkId(userId, data);

    return toUserSettingsPreferences(settings);
  });

/** Validates a non-empty patch of supported user preferences.
 *
 * @param input - Untrusted request payload.
 * @returns The validated settings patch.
 * @throws When the payload is empty, malformed, or contains an invalid supplied setting.
 */
function parseUserSettingsPatch(input: unknown): UserSettingsPatch {
  const result = userSettingsPatchSchema.safeParse(input);
  if (!result.success)
    throw new Error(
      formatTranslation(result.error.issues[0]?.message as TranslationKey),
    );
  if (Object.values(result.data).every((value) => value === undefined))
    throw new Error(formatTranslation("web.error.missingSetting"));
  return result.data;
}
