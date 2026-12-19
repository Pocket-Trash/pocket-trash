import type {
  CurrencyCode,
  MeasurementSystem,
  ThemeMode,
} from "@package/database";
import {
  type LocalePreference,
  resolveLocale,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from "@pocket-trash/localizations";
import { z } from "zod";

/**
 * User settings input rules shared by the web app and the API.
 * Browser-safe: runtime imports stay limited to `zod` and `@pocket-trash/localizations`.
 *
 * @packageDocumentation
 */

/** Currencies a user can pick, as the `currency_code` database enum. */
export const settingsCurrencyCodes = [
  "CAD",
  "USD",
  "EUR",
  "GBP",
  "AUD",
  "JPY",
  "CHF",
  "NZD",
] as const satisfies readonly CurrencyCode[];

/** Measurement systems a user can pick, as the database enum. */
export const settingsMeasurementSystems = [
  "metric",
  "imperial",
] as const satisfies readonly MeasurementSystem[];

/** Themes a user can pick, as the database enum. */
export const settingsThemeModes = [
  "dark",
  "light",
  "system",
] as const satisfies readonly ThemeMode[];

/** A patch of the user's preferences; a field left out stays as it is. Messages are `web.*` keys. */
export const userSettingsPatchSchema = z.object(
  {
    currencyCode: z
      .enum(settingsCurrencyCodes, { error: "web.error.invalidCurrencyCode" })
      .optional(),
    isProfilePublic: z
      .boolean({ error: "web.error.userSettingsObject" })
      .optional(),
    locale: z
      .enum(SUPPORTED_LOCALES, { error: "web.error.invalidLocale" })
      .nullable()
      .optional(),
    measurementSystem: z
      .enum(settingsMeasurementSystems, {
        error: "web.error.invalidMeasurementSystem",
      })
      .optional(),
    publishTrends: z
      .boolean({ error: "web.error.userSettingsObject" })
      .optional(),
    theme: z
      .enum(settingsThemeModes, { error: "web.error.invalidTheme" })
      .optional(),
  },
  { error: "web.error.userSettingsObject" },
);

/** Stored or default preference values. */
type StoredUserSettings = {
  /** Preferred ISO currency code. */
  currencyCode: CurrencyCode;
  /** Whether public surfaces may identify the account and expose its profile. */
  isProfilePublic: boolean;
  /** Stored locale, or `null` for automatic selection. */
  locale?: string | null;
  /** App-wide measurement display system. */
  measurementSystem: MeasurementSystem;
  /** Whether privacy-filtered personal Trends are public. */
  publishTrends: boolean;
  /** Preferred light, dark, or system theme. */
  theme: ThemeMode;
};

/**
 * Keeps the preference fields and resolves a saved locale to a supported one.
 *
 * @param settings - Stored or default settings, possibly with database fields.
 * @returns Preferences with a canonical locale or the automatic `null`.
 */
export function toUserSettingsPreferences(settings: StoredUserSettings) {
  return {
    currencyCode: settings.currencyCode,
    isProfilePublic: settings.isProfilePublic,
    locale: settings.locale
      ? resolveLocale(settings.locale as LocalePreference)
      : (null as SupportedLocale | null),
    measurementSystem: settings.measurementSystem,
    publishTrends: settings.publishTrends,
    theme: settings.theme,
  };
}
