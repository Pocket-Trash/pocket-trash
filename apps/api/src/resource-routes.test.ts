import { ResourceRuleError, UploadSessionError } from "@package/services";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { staff } from "./user-routes.fixtures.js";
import type { UserRuntime, UserServices } from "./user-routes.js";

/** A resource card as the service returns it: raw-query dates are Postgres text. */
const card = {
  categories: [{ id: 1, name: "Guides", slug: "guides" }],
  coverImageUrl: null,
  createdAt: "2026-12-01 00:00:00.123456+00",
  currentVersion: {
    fileCount: 1,
    fileId: 4,
    fileName: "guide.pdf",
    id: 3,
    version: 1,
  },
  downloadCount: 2,
  id: 9,
  isPrivate: false,
  name: "Guide",
  privateReason: null,
  uploaderClerkId: "user_other",
  uploaderIsProfilePublic: false,
  uploaderUsername: "hidden_name",
};

/**
 * Builds an app whose resource routes use a fake service.
 *
 * @returns The app and the fake service.
 */
function setup() {
  const resources = {
    addVersion: vi.fn(async () => ({ id: 5, version: 2 })),
    create: vi.fn(async () => ({ id: 11 })),
    downloadFile: vi.fn(async () => "https://cdn.example/guide.pdf"),
    downloadVersion: vi.fn(async () => null),
    getDetail: vi.fn(async () => null),
    listCategories: vi.fn(async () => []),
    listDirectory: vi.fn(async (slugs: string[]) => {
      if (slugs.includes("Guides"))
        throw new ResourceRuleError(
          "invalid",
          "Resource category filters are invalid.",
        );
      return {
        categories: [],
        invalidFilters: [],
        resources: [card],
      };
    }),
    listOwnerTrash: vi.fn(async () => [
      {
        deletedAt: "2026-12-02 10:00:00+00",
        deletedByRole: "owner",
        deletedByUsername: "me",
        id: 9,
        isPrivate: false,
        name: "Guide",
        uploaderUsername: "me",
      },
    ]),
    restore: vi.fn(async () => undefined),
    setVisibility: vi.fn(async () => {
      throw new ResourceRuleError(
        "not_found",
        "Resource visibility update is not allowed.",
      );
    }),
    softDelete: vi.fn(async () => ({ deletedByRole: "owner" })),
    update: vi.fn(async () => ({ id: 9 })),
  };
  const authenticate = vi.fn(async () => staff);
  const runtime: UserRuntime = {
    authenticate,
    services: {
      catalog: {} as UserServices["catalog"],
      collections: {} as UserServices["collections"],
      resources: resources as unknown as UserServices["resources"],
      feedback: {} as UserServices["feedback"],
      notifications: {} as UserServices["notifications"],
      trends: {} as UserServices["trends"],
      search: {} as UserServices["search"],
      userSettings: {} as UserServices["userSettings"],
      users: {} as UserServices["users"],
    },
  };
  return {
    app: createApp({ userRuntime: runtime }),
    authenticate,
    resources,
  };
}

/** Headers that carry a test session token. */
const headers = { authorization: "Bearer token" };

/**
 * Builds a one-byte file.
 *
 * @param name - File name.
 * @returns The file.
 */
const file = (name: string) => new File(["x"], name, { type: "text/plain" });

describe("resource routes", () => {
  it("lists the directory without Clerk IDs or hidden usernames", async () => {
    const { app, resources } = setup();
    const response = await app.request(
      "/api/v0/resources?category=guides&category=maps",
      { headers },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      /** Listed resources. */
      resources: Record<string, unknown>[];
    };
    expect(body.resources[0]).not.toHaveProperty("uploaderClerkId");
    expect(body.resources[0]).toMatchObject({
      canEdit: false,
      createdAt: "2026-12-01T00:00:00.123Z",
      uploaderUsername: null,
    });
    expect(resources.listDirectory).toHaveBeenCalledWith(
      ["guides", "maps"],
      expect.objectContaining({ clerkId: "user_staff", role: "user" }),
    );
  });

  it("returns trash dates as ISO and rejects a category name as a filter", async () => {
    const { app } = setup();
    const trash = await app.request("/api/v0/resources/trash", { headers });
    expect(await trash.json()).toMatchObject([
      { deletedAt: "2026-12-02T10:00:00.000Z", id: 9 },
    ]);
    const filtered = await app.request("/api/v0/resources?category=Guides", {
      headers,
    });
    expect(filtered.status).toBe(422);
  });

  it("returns 404 for a hidden resource or a missing download", async () => {
    const { app } = setup();
    for (const [path, method] of [
      ["/api/v0/resources/9", "GET"],
      ["/api/v0/resources/9/versions/3/download", "POST"],
    ] as const) {
      const response = await app.request(path, { headers, method });
      expect(response.status).toBe(404);
    }
  });

  it("returns a signed download URL", async () => {
    const { app, resources } = setup();
    const response = await app.request("/api/v0/resources/9/files/4/download", {
      headers,
      method: "POST",
    });
    expect(await response.json()).toEqual({
      url: "https://cdn.example/guide.pdf",
    });
    expect(resources.downloadFile).toHaveBeenCalledWith(
      9,
      4,
      expect.objectContaining({ clerkId: "user_staff" }),
    );
  });

  it("maps a resource the caller may not change to 404", async () => {
    const { app } = setup();
    const response = await app.request("/api/v0/resources/9/visibility", {
      body: JSON.stringify({ isPublic: false }),
      headers: { ...headers, "content-type": "application/json" },
      method: "PUT",
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });

  it("creates a resource from a multipart form", async () => {
    const { app, authenticate, resources } = setup();
    const form = new FormData();
    form.append("name", "Guide");
    form.append("description", "How to");
    form.append("categories", "Guides");
    form.append("files", file("guide.pdf"));
    form.append("images", file("cover.png"));
    form.append("isPrivate", "true");
    const response = await app.request("/api/v0/resources", {
      body: form,
      headers,
      method: "POST",
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: 11 });
    expect(resources.create.mock.calls[0]).toMatchObject([
      {
        actor: { clerkId: "user_staff", role: "user" },
        categories: ["Guides"],
        files: [{ contentType: "text/plain", fileName: "guide.pdf" }],
        images: [{ fileName: "cover.png" }],
        isPrivate: true,
        name: "Guide",
      },
    ]);
    expect(authenticate).toHaveBeenCalledWith(expect.anything(), {
      limiter: "USER_WRITE_LIMITER",
      route: "/api/v0/resources",
    });
  });

  it("reports a storage write failure as a retryable 502", async () => {
    const { app, resources } = setup();
    resources.create.mockRejectedValueOnce(
      new UploadSessionError("upload_failed", 502),
    );
    const form = new FormData();
    form.append("name", "Guide");
    form.append("description", "How to");
    form.append("categories", "Guides");
    form.append("files", file("guide.pdf"));
    form.append("images", file("cover.png"));
    const response = await app.request("/api/v0/resources", {
      body: form,
      headers,
      method: "POST",
    });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: "bad_gateway",
      message: "upload_failed",
    });
  });

  it("rejects a multipart form with no files", async () => {
    const { app, resources } = setup();
    const form = new FormData();
    form.append("name", "Guide");
    form.append("description", "How to");
    form.append("categories", "Guides");
    form.append("images", file("cover.png"));
    const response = await app.request("/api/v0/resources", {
      body: form,
      headers,
      method: "POST",
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "invalid_request",
      fieldErrors: { files: ["error.generic"] },
    });
    expect(resources.create).not.toHaveBeenCalled();
  });
});
