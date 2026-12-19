import type { UploadActor } from "@package/services";
import { describe, expect, it, vi } from "vitest";
import { createApp, openApiJsonPath } from "./app.js";
import { item, product, staff } from "./user-routes.fixtures.js";
import type { UserRuntime, UserServices } from "./user-routes.js";

/**
 * Builds an app whose user routes use fake services.
 *
 * @param actor - Actor the token resolves to, `null`, `"rate_limited"`, or `"clerk_busy"`.
 * @returns The app, the fake collection reads, and the cleanup spies.
 */
function setup(
  actor: UploadActor | "rate_limited" | "clerk_busy" | null = staff,
) {
  const collections = {
    getDeletionContext: vi.fn(async () => null),
    getOwnedCollection: vi.fn(async () => null),
    getOwnedItem: vi.fn(async (_actor: UploadActor, id: number) =>
      id === item.collectionItemId ? item : null,
    ),
    listOwned: vi.fn(async () => [item]),
    listOwnedCollections: vi.fn(async () => []),
    listOwnedStatusItems: vi.fn(async () => [
      {
        collectionId: 3,
        collectionItemId: 7,
        current: true,
        name: "Daily spinner",
        ownerUserId: 9,
        productId: 5,
        statuses: ["want-to-sell" as const],
      },
    ]),
  };
  const close = vi.fn(async () => {});
  const runtime: UserRuntime = {
    authenticate: vi.fn(async () => actor),
    close,
    services: {
      catalog: {
        getProduct: vi.fn(async () => product),
        searchProducts: vi.fn(async () => ({
          items: [product],
          page: 2,
          pageSize: 20,
          total: 21,
        })),
      } as unknown as UserServices["catalog"],
      collections: collections as unknown as UserServices["collections"],
      search: {} as UserServices["search"],
      users: {} as UserServices["users"],
      notifications: {} as UserServices["notifications"],
      userSettings: {} as UserServices["userSettings"],
      feedback: {} as UserServices["feedback"],
      trends: {} as UserServices["trends"],
      resources: {} as UserServices["resources"],
    },
  };
  return {
    app: createApp({ userRuntime: runtime }),
    close,
    collections,
    runtime,
  };
}

describe("user routes", () => {
  it("returns 401 without a valid token and still closes the pool", async () => {
    const { app, close } = setup(null);
    const response = await app.request("/api/v0/collections");
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(close).toHaveBeenCalledOnce();
  });

  it("returns 429 with retry-after when the read limit is reached", async () => {
    const { app, runtime } = setup("rate_limited");
    const response = await app.request("/api/v0/collection-items/7");
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(runtime.authenticate).toHaveBeenCalledWith(expect.any(Request), {
      limiter: "USER_READ_LIMITER",
      route: "/api/v0/collection-items/:collectionItemId",
    });
  });

  it("returns 503 with retry-after when Clerk rate-limits key verification", async () => {
    const { app } = setup("clerk_busy");
    const response = await app.request("/api/v0/collection-items/7");
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("10");
    await expect(response.json()).resolves.toEqual({
      error: "service_unavailable",
    });
  });

  it("returns 404 for another user's records, even for a staff token", async () => {
    const { app, collections } = setup();
    expect((await app.request("/api/v0/collection-items/8")).status).toBe(404);
    expect((await app.request("/api/v0/collections/3")).status).toBe(404);
    expect(
      (await app.request("/api/v0/collection-items?collectionId=3")).status,
    ).toBe(404);
    expect(collections.getOwnedItem).toHaveBeenCalledWith(
      { clerkId: "user_staff", role: "user" },
      8,
    );
    expect(collections.listOwned).not.toHaveBeenCalled();
  });

  it("leaves out Clerk IDs, storage paths, and deleted images", async () => {
    const { app } = setup();
    const response = await app.request("/api/v0/collection-items/7");
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).not.toContain("user_");
    expect(body).not.toContain("objectPath");
    expect(JSON.parse(body)).toMatchObject({
      current: false,
      finishOptionId: 11,
      images: [{ id: 1, url: "https://cdn.example/1.webp" }],
      ownershipPeriods: [{ effectiveStartDate: null, id: 4 }],
    });
    expect(JSON.parse(body).images).toHaveLength(1);
  });

  it("maps notes, prices, statuses, and saved privacy", async () => {
    const { app } = setup();
    const body = await (await app.request("/api/v0/collection-items/7")).json();
    expect(body).toMatchObject({
      notes: [{ content: "Smooth spin", id: "n1", name: "Feel" }],
      pricePaid: { amountMinor: 4500, currencyCode: "CAD", isPublic: false },
      priceSold: null,
      savedIsPrivate: true,
      statuses: { private: ["want_to_sell"], public: ["favorite"] },
    });
  });

  it("serves the statuses route instead of reading it as an item ID", async () => {
    const { app, collections } = setup();
    const response = await app.request("/api/v0/collection-items/statuses");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      {
        collectionId: 3,
        collectionItemId: 7,
        current: true,
        name: "Daily spinner",
        productId: 5,
        statuses: ["want-to-sell"],
      },
    ]);
    expect(collections.getOwnedItem).not.toHaveBeenCalled();
  });

  it("lists departed items only when asked", async () => {
    const { app, collections } = setup();
    await app.request("/api/v0/collection-items");
    await app.request("/api/v0/collection-items?includeDeparted=true");
    expect(collections.listOwned.mock.calls.map((call) => call.at(2))).toEqual([
      { includeDeparted: false },
      { includeDeparted: true },
    ]);
  });

  it("returns a product without its owner or deleted images", async () => {
    const { app } = setup();
    const response = await app.request("/api/v0/products/spinner/spinner");
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).not.toContain("user_");
    expect(JSON.parse(body)).toMatchObject({
      images: [{ id: 3 }],
      maker: { id: 1, name: "Maker", slug: "maker" },
    });
    expect(JSON.parse(body).images).toHaveLength(1);
  });

  it("searches products as a regular user without returning owners", async () => {
    const { app, runtime } = setup();
    const response = await app.request(
      "/api/v0/products?query=%20orbit%20&page=2&typeSlug=spinner",
    );
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).not.toContain("user_");
    expect(JSON.parse(body)).toMatchObject({
      items: [{ id: 5, images: [{ id: 3 }] }],
      page: 2,
      pageSize: 20,
      total: 21,
    });
    expect(runtime.services.catalog.searchProducts).toHaveBeenCalledWith({
      page: 2,
      productTypeSlug: "spinner",
      query: "orbit",
      viewer: expect.objectContaining({ role: "user" }),
    });
  });

  it("rejects a product search shorter than 2 characters", async () => {
    const { app } = setup();
    const response = await app.request("/api/v0/products?query=%20o%20");
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      fieldErrors: { query: [expect.any(String)] },
    });
  });

  it("marks 404s private and closes the pool", async () => {
    const { app, close } = setup();
    const response = await app.request("/api/v0/collection-items/8");
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(close).toHaveBeenCalledOnce();
  });

  it("reports invalid identifiers by field path", async () => {
    const { app } = setup();
    const response = await app.request("/api/v0/collection-items/abc");
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "invalid_request",
      fieldErrors: { collectionItemId: [expect.any(String)] },
    });
  });

  it("documents every read route with its 429", async () => {
    const document = (await (
      await createApp().request(openApiJsonPath)
    ).json()) as {
      /** Documented paths. */
      paths: Record<
        string,
        Record<
          string,
          {
            /** Operation ID. */
            operationId: string;
            /** Documented responses by status. */
            responses: Record<string, unknown>;
          }
        >
      >;
    };
    const operations = Object.values(document.paths).flatMap((path) =>
      Object.values(path),
    );
    for (const operationId of [
      "getCatalogOptions",
      "getCollection",
      "getCollectionDeletionContext",
      "getCollectionItem",
      "getProduct",
      "listCollectionItemStatuses",
      "listCollectionItems",
      "listCollections",
      "searchProducts",
    ]) {
      const operation = operations.find((o) => o.operationId === operationId);
      expect(operation?.responses).toHaveProperty("429");
    }
  });
});
