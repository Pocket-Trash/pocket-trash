import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { staff } from "./user-routes.fixtures.js";
import type { UserRuntime, UserServices } from "./user-routes.js";

/** A status item as the service returns it, with a field the API must drop. */
const statusItem = {
  collectionId: 3,
  collectionItemId: 7,
  current: true,
  name: "Daily spinner",
  ownerClerkId: "user_owner",
  ownerUserId: 9,
  productId: 5,
  statuses: ["want-to-sell"],
};

/**
 * Builds an app whose trends routes use fake services.
 *
 * @returns The app and the fake services.
 */
function setup() {
  const trends = {
    getPublicActivityTrends: vi.fn(async (range: string) => ({
      granularity: "day",
      range,
      values: [
        {
          bucketStart: new Date("2026-12-01T00:00:00.000Z"),
          catalogCount: 2,
          collectionCount: null,
        },
      ],
    })),
    getPublicCollectionLifecycleTrends: vi.fn(async () => null),
    getUserCollectionHistoryTrends: vi.fn(
      async (_clerkId: string, range: string) => ({
        exactDateCount: 1,
        granularity: "week",
        imputedDateCount: 0,
        range,
        values: [],
      }),
    ),
    getPublicSpinnerTrends: vi.fn(async () => null),
    getUserActivityTrends: vi.fn(async (_clerkId: string, range: string) => ({
      granularity: "month",
      range,
      values: [],
    })),
  };
  const collections = {
    listPublicStatusItems: vi.fn(async () => [statusItem]),
  };
  const runtime: UserRuntime = {
    authenticate: vi.fn(async () => staff),
    services: {
      catalog: {} as UserServices["catalog"],
      collections: collections as unknown as UserServices["collections"],
      feedback: {} as UserServices["feedback"],
      notifications: {} as UserServices["notifications"],
      trends: trends as unknown as UserServices["trends"],
      userSettings: {} as UserServices["userSettings"],
      search: {} as UserServices["search"],
      users: {} as UserServices["users"],
      resources: {} as UserServices["resources"],
    },
  };
  return { app: createApp({ userRuntime: runtime }), collections, trends };
}

/** Headers that carry a test session token. */
const headers = { authorization: "Bearer token" };

describe("trends routes", () => {
  it("reads a public chart, with dates as ISO strings", async () => {
    const { app, trends } = setup();
    const response = await app.request(
      "/api/v0/trends/public/activity?range=30-days",
      { headers },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      granularity: "day",
      range: "30-days",
      values: [
        {
          bucketStart: "2026-12-01T00:00:00.000Z",
          catalogCount: 2,
          collectionCount: null,
        },
      ],
    });
    expect(trends.getPublicActivityTrends).toHaveBeenCalledWith("30-days");
  });

  it("returns null for a chart that was never generated", async () => {
    const { app } = setup();
    const response = await app.request("/api/v0/trends/public/spinners", {
      headers,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
  });

  it("keeps only declared fields on public status items", async () => {
    const { app } = setup();
    const response = await app.request("/api/v0/trends/public/status-items", {
      headers,
    });
    const [item] = (await response.json()) as Record<string, unknown>[];
    expect(item).not.toHaveProperty("ownerClerkId");
    expect(item).toMatchObject({ collectionItemId: 7, ownerUserId: 9 });
  });

  it("rejects an unknown chart or range", async () => {
    const { app } = setup();
    for (const path of [
      "/api/v0/trends/public/unknown",
      "/api/v0/trends/public/activity?range=decade",
      "/api/v0/trends/me/activity",
    ]) {
      const response = await app.request(path, { headers });
      expect(response.status).toBe(400);
    }
  });

  it("reads the signed-in user's own activity", async () => {
    const { app, trends } = setup();
    const response = await app.request("/api/v0/trends/me/activity?range=all", {
      headers,
    });
    expect(response.status).toBe(200);
    expect(trends.getUserActivityTrends).toHaveBeenCalledWith(
      "user_staff",
      "all",
    );
  });

  it("reads lifecycle trends with filters, not as a chart name", async () => {
    const { app, trends } = setup();
    const response = await app.request(
      "/api/v0/trends/public/lifecycle?range=year&makerId=5",
      { headers },
    );
    expect(response.status).toBe(200);
    expect(trends.getPublicCollectionLifecycleTrends).toHaveBeenCalledWith(
      "year",
      { makerId: 5 },
    );
  });

  it("reads the signed-in user's collection history", async () => {
    const { app, trends } = setup();
    const response = await app.request(
      "/api/v0/trends/me/collection-history?range=6-months",
      { headers },
    );
    expect(await response.json()).toEqual({
      exactDateCount: 1,
      granularity: "week",
      imputedDateCount: 0,
      range: "6-months",
      values: [],
    });
    expect(trends.getUserCollectionHistoryTrends).toHaveBeenCalledWith(
      "user_staff",
      "6-months",
    );
  });

  it("reads a published user's status items by username", async () => {
    const { app, collections } = setup();
    const response = await app.request("/api/v0/trends/users/maker_fan", {
      headers,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      items: [{ collectionItemId: 7 }],
    });
    expect(collections.listPublicStatusItems).toHaveBeenCalledWith("maker_fan");
  });
});
