import type { UploadActor } from "@package/services";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { staff } from "./user-routes.fixtures.js";
import type { UserRuntime, UserServices } from "./user-routes.js";

/**
 * Builds an app whose notification routes use fake services.
 *
 * @param actor - Actor the token resolves to, or `null`.
 * @returns The app and the fake notification service.
 */
function setup(actor: UploadActor | null = staff) {
  const notifications = {
    countUnreadForClerkId: vi.fn(async () => 3),
    listForClerkId: vi.fn(async (_clerkId: string, page: number) => ({
      items: [
        {
          createdAt: "2026-12-01T00:00:00.000Z",
          id: 11,
          message: "Your product was **approved**.",
          read: false,
          title: "Approved",
        },
      ],
      page,
      pageCount: 2,
    })),
    markReadForClerkId: vi.fn(async () => 1),
  };
  const runtime: UserRuntime = {
    authenticate: vi.fn(async () => actor),
    services: {
      catalog: {} as UserServices["catalog"],
      collections: {} as UserServices["collections"],
      feedback: {} as UserServices["feedback"],
      search: {} as UserServices["search"],
      users: {} as UserServices["users"],
      notifications,
      userSettings: {} as UserServices["userSettings"],
      resources: {} as UserServices["resources"],
      trends: {} as UserServices["trends"],
    },
  };
  return { app: createApp({ userRuntime: runtime }), notifications, runtime };
}

/** Headers that carry a test session token. */
const headers = { authorization: "Bearer token" };

describe("notification routes", () => {
  it("counts the signed-in user's unread notifications", async () => {
    const { app, notifications } = setup();
    const response = await app.request("/api/v0/notifications/unread-count", {
      headers,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ unreadCount: 3 });
    expect(notifications.countUnreadForClerkId).toHaveBeenCalledWith(
      "user_staff",
    );
  });

  it("lists one page of the user's notifications", async () => {
    const { app, notifications } = setup();
    const response = await app.request("/api/v0/notifications?page=2", {
      headers,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      items: [
        {
          createdAt: "2026-12-01T00:00:00.000Z",
          id: 11,
          message: "Your product was **approved**.",
          read: false,
          title: "Approved",
        },
      ],
      page: 2,
      pageCount: 2,
    });
    expect(notifications.listForClerkId).toHaveBeenCalledWith("user_staff", 2);
  });

  it("starts at page 1 and rejects a page below 1", async () => {
    const { app, notifications } = setup();
    await app.request("/api/v0/notifications", { headers });
    expect(notifications.listForClerkId).toHaveBeenCalledWith("user_staff", 1);
    const response = await app.request("/api/v0/notifications?page=0", {
      headers,
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      fieldErrors: { page: [expect.any(String)] },
    });
  });

  it("marks the user's own notifications read and returns what is left", async () => {
    const { app, notifications, runtime } = setup();
    const response = await app.request("/api/v0/notifications/read", {
      body: JSON.stringify({ ids: [11, 12] }),
      headers: { ...headers, "content-type": "application/json" },
      method: "POST",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ unreadCount: 1 });
    expect(notifications.markReadForClerkId).toHaveBeenCalledWith(
      "user_staff",
      [11, 12],
    );
    expect(runtime.authenticate).toHaveBeenCalledWith(expect.any(Request), {
      limiter: "USER_WRITE_LIMITER",
      route: "/api/v0/notifications/read",
    });
  });

  it("rejects more than one page of IDs", async () => {
    const { app, notifications } = setup();
    const response = await app.request("/api/v0/notifications/read", {
      body: JSON.stringify({
        ids: Array.from({ length: 21 }, (_, i) => i + 1),
      }),
      headers: { ...headers, "content-type": "application/json" },
      method: "POST",
    });
    expect(response.status).toBe(400);
    expect(notifications.markReadForClerkId).not.toHaveBeenCalled();
  });

  it("returns 401 without a valid token", async () => {
    const { app, notifications } = setup(null);
    const response = await app.request("/api/v0/notifications/unread-count", {
      headers,
    });
    expect(response.status).toBe(401);
    expect(notifications.countUnreadForClerkId).not.toHaveBeenCalled();
  });
});
