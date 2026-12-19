import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { staff } from "./user-routes.fixtures.js";
import type { UserRuntime, UserServices } from "./user-routes.js";

/** Settings a user saved, as the database returns them. */
const saved = {
  currencyCode: "CAD" as const,
  isProfilePublic: true,
  locale: "es-MX",
  measurementSystem: "imperial" as const,
  publishTrends: false,
  theme: "dark" as const,
  userId: 9,
};

/**
 * Builds an app whose settings routes use a fake settings service.
 *
 * @param stored - Saved settings, or `null` for a user who never saved any.
 * @returns The app and the fake settings service.
 */
function setup(stored: typeof saved | null = saved) {
  const userSettings = {
    getByClerkId: vi.fn(async () => stored),
    patchForClerkId: vi.fn(async (_clerkId: string, patch: object) => ({
      ...saved,
      ...patch,
    })),
  };
  const runtime: UserRuntime = {
    authenticate: vi.fn(async () => staff),
    services: {
      catalog: {} as UserServices["catalog"],
      collections: {} as UserServices["collections"],
      feedback: {} as UserServices["feedback"],
      search: {} as UserServices["search"],
      users: {} as UserServices["users"],
      notifications: {} as UserServices["notifications"],
      userSettings: userSettings as unknown as UserServices["userSettings"],
      resources: {} as UserServices["resources"],
      trends: {} as UserServices["trends"],
    },
  };
  return { app: createApp({ userRuntime: runtime }), userSettings };
}

/** Headers that carry a test session token. */
const headers = { authorization: "Bearer token" };

describe("settings routes", () => {
  it("reads the user's saved settings without the database user ID", async () => {
    const { app, userSettings } = setup();
    const response = await app.request("/api/v0/settings", { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      hasSavedSettings: true,
      settings: {
        currencyCode: "CAD",
        isProfilePublic: true,
        locale: "es-MX",
        measurementSystem: "imperial",
        publishTrends: false,
        theme: "dark",
      },
    });
    expect(userSettings.getByClerkId).toHaveBeenCalledWith("user_staff");
  });

  it("returns the defaults for a user who never saved settings", async () => {
    const { app } = setup(null);
    const response = await app.request("/api/v0/settings", { headers });
    expect(await response.json()).toEqual({
      hasSavedSettings: false,
      settings: {
        currencyCode: "USD",
        isProfilePublic: false,
        locale: null,
        measurementSystem: "metric",
        publishTrends: false,
        theme: "system",
      },
    });
  });

  it("saves only the fields sent, for the signed-in user", async () => {
    const { app, userSettings } = setup();
    const response = await app.request("/api/v0/settings", {
      body: JSON.stringify({ currencyCode: "EUR", targetUserId: "user_other" }),
      headers: { ...headers, "content-type": "application/json" },
      method: "PATCH",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ currencyCode: "EUR" });
    expect(userSettings.patchForClerkId).toHaveBeenCalledWith("user_staff", {
      currencyCode: "EUR",
    });
  });

  it("rejects an empty or invalid patch without saving", async () => {
    const { app, userSettings } = setup();
    for (const [body, field, message] of [
      [{}, "", "web.error.missingSetting"],
      [{ theme: "sepia" }, "theme", "web.error.invalidTheme"],
    ] as const) {
      const response = await app.request("/api/v0/settings", {
        body: JSON.stringify(body),
        headers: { ...headers, "content-type": "application/json" },
        method: "PATCH",
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: "invalid_request",
        fieldErrors: { [field]: [message] },
      });
    }
    expect(userSettings.patchForClerkId).not.toHaveBeenCalled();
  });
});
