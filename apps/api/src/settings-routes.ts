import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { defaultUserSettings } from "@package/services";
import {
  settingsCurrencyCodes,
  settingsMeasurementSystems,
  settingsThemeModes,
  toUserSettingsPreferences,
  userSettingsPatchSchema,
} from "@package/services/user-settings-input";
import type { ApiEnv } from "./app.js";
import {
  commonResponses,
  ok,
  type ResolveUserRuntime,
  userMiddleware,
  validationHook,
} from "./user-routes.js";
import {
  jsonBody,
  userWriteMiddleware,
  writeResponses,
} from "./user-write-routes.js";

/** Changes the user's preferences; a field left out stays as it is. */
// Derived so the schema has `.openapi`; shared schemas load before it is added.
export const SettingsPatchBody = userSettingsPatchSchema
  .extend({})
  .refine(
    (patch) => Object.values(patch).some((value) => value !== undefined),
    "web.error.missingSetting",
  )
  .openapi("UserSettingsPatch");

/** The user's preferences. */
const SettingsSchema = z
  .object({
    currencyCode: z.enum(settingsCurrencyCodes),
    isProfilePublic: z.boolean().openapi({
      description:
        "Whether public pages may name the account and show its profile.",
    }),
    locale: z.string().nullable().openapi({
      description:
        "`null` clears the saved language. The web app then saves the language it is showing again.",
    }),
    measurementSystem: z.enum(settingsMeasurementSystems),
    publishTrends: z.boolean().openapi({
      description:
        "Whether the user's privacy-filtered trends are public. Takes effect only while `isProfilePublic` is `true`.",
    }),
    theme: z.enum(settingsThemeModes),
  })
  .openapi("UserSettings");

/**
 * Registers the routes that read and change the signed-in user's preferences.
 *
 * @param api - API router mounted at the API prefix.
 * @param resolveRuntime - Resolves the user runtime for a request.
 */
export function registerSettingsRoutes(
  api: OpenAPIHono<ApiEnv>,
  resolveRuntime: ResolveUserRuntime,
) {
  const security = [{ ClerkBearer: [] }];

  api.openapi(
    createRoute({
      method: "get",
      path: "/settings",
      operationId: "getSettings",
      summary: "Read the user's settings",
      tags: ["Settings"],
      security,
      middleware: [userMiddleware(resolveRuntime, "USER_READ_LIMITER")],
      responses: {
        ...ok(
          z
            .object({
              hasSavedSettings: z.boolean().openapi({
                description:
                  "`false` when the user never saved settings and `settings` holds the defaults.",
              }),
              settings: SettingsSchema,
            })
            .openapi("UserSettingsState"),
          "The user's settings.",
        ),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const saved = await services.userSettings.getByClerkId(
        context.get("userActor").clerkId,
      );
      return context.json(
        {
          hasSavedSettings: saved !== null,
          settings: toUserSettingsPreferences(saved ?? defaultUserSettings),
        },
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "patch",
      path: "/settings",
      operationId: "updateSettings",
      summary: "Change the user's settings",
      description:
        'Send at least one field; an empty patch returns 400 with the `web.error.missingSetting` message under the `""` key. A field left out stays as it is.',
      tags: ["Settings"],
      security,
      middleware: userWriteMiddleware(resolveRuntime),
      request: { body: jsonBody(SettingsPatchBody) },
      responses: {
        ...ok(SettingsSchema, "The saved settings."),
        ...commonResponses,
        400: writeResponses[400],
        413: writeResponses[413],
        429: writeResponses[429],
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const saved = await services.userSettings.patchForClerkId(
        context.get("userActor").clerkId,
        context.req.valid("json"),
      );
      return context.json(toUserSettingsPreferences(saved), 200);
    },
    validationHook,
  );
}
