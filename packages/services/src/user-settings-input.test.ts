import { schema } from "@package/database";
import { describe, expect, it } from "vitest";
import {
  settingsCurrencyCodes,
  settingsMeasurementSystems,
  settingsThemeModes,
  toUserSettingsPreferences,
  userSettingsPatchSchema,
} from "./user-settings-input.js";

describe("user settings input", () => {
  it("offers every value the database accepts", () => {
    expect([...settingsCurrencyCodes].sort()).toEqual(
      [...schema.currencyCodes].sort(),
    );
    expect([...settingsMeasurementSystems].sort()).toEqual(
      [...schema.measurementSystems].sort(),
    );
    expect([...settingsThemeModes].sort()).toEqual(
      [...schema.themeModes].sort(),
    );
  });

  it("keeps supplied fields and drops unknown ones", () => {
    expect(
      userSettingsPatchSchema.parse({
        currencyCode: "EUR",
        locale: null,
        targetUserId: "user_other",
      }),
    ).toEqual({ currencyCode: "EUR", locale: null });
  });

  it("rejects values outside each list with its localization key", () => {
    for (const [patch, message] of [
      [{ currencyCode: "BTC" }, "web.error.invalidCurrencyCode"],
      [{ measurementSystem: "cubits" }, "web.error.invalidMeasurementSystem"],
      [{ theme: "sepia" }, "web.error.invalidTheme"],
      [{ locale: "fr-FR" }, "web.error.invalidLocale"],
      [{ locale: "es" }, "web.error.invalidLocale"],
      [{ isProfilePublic: "yes" }, "web.error.userSettingsObject"],
      [[], "web.error.userSettingsObject"],
    ] as const) {
      const result = userSettingsPatchSchema.safeParse(patch);
      expect(result.error?.issues[0]?.message).toBe(message);
    }
  });

  it("resolves a saved locale and leaves automatic selection as null", () => {
    const base = {
      currencyCode: "USD" as const,
      isProfilePublic: false,
      measurementSystem: "metric" as const,
      publishTrends: false,
      theme: "system" as const,
    };
    expect(toUserSettingsPreferences({ ...base, locale: "es-MX" }).locale).toBe(
      "es-MX",
    );
    expect(toUserSettingsPreferences({ ...base, locale: null }).locale).toBe(
      null,
    );
  });
});
