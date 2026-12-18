import type {
  CatalogImage,
  UploadActor,
  UserCollectionItem,
} from "@package/services";
import { describe, expect, it, vi } from "vitest";
import { createApp, openApiJsonPath } from "./app.js";
import type { UserRuntime, UserServices } from "./user-routes.js";

/** Staff actor whose token reaches the user routes. */
const staff: UploadActor = { clerkId: "user_staff", role: "admin" };

/**
 * Builds one stored image.
 *
 * @param id - Image ID.
 * @param deletedByClerkId - Staff member who deleted it, if deleted.
 * @returns A stored image with storage and account fields.
 */
function image(
  id: number,
  deletedByClerkId: string | null = null,
): CatalogImage {
  return {
    contentType: "image/webp",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    deletedAt: deletedByClerkId ? new Date("2026-02-01T00:00:00.000Z") : null,
    deletedByClerkId,
    deletedByRole: deletedByClerkId ? "admin" : null,
    fileName: `${id}.webp`,
    id,
    objectPath: `images/user_owner/${id}.webp`,
    position: id,
    size: 100,
    url: `https://cdn.example/${id}.webp`,
  };
}

/** An owned item with one staff-uploaded image and one image staff deleted. */
const item = {
  approvalStatus: "approved",
  bearing: null,
  bearingOverride: null,
  canAdminister: true,
  canEdit: true,
  collectionId: 3,
  collectionIsPrivate: false,
  collectionItemId: 7,
  collectionName: "Desk",
  compatibleButtonId: null,
  compatibleButtonName: null,
  currentlyOwned: false,
  description: null,
  descriptionOverride: null,
  displayName: "Daily spinner",
  effectiveSliderSetup: null,
  finishOption: null,
  imageCount: 2,
  images: [image(1), image(2, "user_staff")],
  includedInsert: null,
  includedPlate: null,
  installedButtonId: null,
  installedInsertId: null,
  installedOnSliderId: null,
  installedPlateId: null,
  isAdminPrivate: false,
  isPrivate: false,
  makerId: 1,
  makerName: "Maker",
  makerSlug: "maker",
  makerUrl: null,
  materials: [],
  metadata: {
    notes: [
      {
        content: "Smooth spin",
        id: "n1",
        isPublic: false,
        name: "Feel",
        position: 0,
      },
    ],
    pricePaid: { amountMinor: 4500, currencyCode: "CAD", isPublic: false },
    statuses: { private: ["want_to_sell"], public: ["favorite"] },
  },
  name: "Spinner",
  ownerClerkId: "user_owner",
  ownerImageUrl: null,
  ownerIsProfilePublic: false,
  ownerUserId: 9,
  ownerUsername: "owner",
  ownershipPeriods: [
    {
      effectiveEndDate: null,
      effectiveStartDate: "2026-01-01",
      endedRecordedAt: null,
      entryReason: "unknown",
      exitReason: null,
      id: 4,
      startDateImputed: true,
      startedRecordedAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    },
  ],
  productId: 5,
  productImages: [],
  productSlug: "spinner",
  productTypeId: 2,
  productTypeName: "Spinner",
  productTypeSlug: "spinner",
  savedIsPrivate: true,
  sourceProductFinishOptionId: 11,
} as unknown as UserCollectionItem;

/** A product owned by another user, with one live and one deleted image. */
const product = {
  aliases: [],
  approvalStatus: "approved",
  bearing: null,
  buttonDiameter: null,
  clickCount: null,
  compatibleButtonId: null,
  compatibleButtonName: null,
  compatibleParts: [],
  compatiblePens: [],
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  description: null,
  diameter: null,
  finishOptions: [],
  id: 5,
  images: [image(3), image(4, "user_staff")],
  includedInsert: null,
  includedPlate: null,
  isPrivate: false,
  length: null,
  magnetLayout: null,
  makerId: 1,
  makerName: "Maker",
  makerSlug: "maker",
  materials: [],
  name: "Spinner",
  ownerClerkId: "user_owner",
  productLinks: [],
  productTypeId: 2,
  productTypeName: "Spinner",
  productTypeSlug: "spinner",
  refillCompatibility: [],
  refillModel: null,
  refillOfferings: [],
  slug: "spinner",
  spinDiameter: null,
  thickness: null,
  thicknessWithButton: null,
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  usesInserts: null,
  weight: null,
  width: null,
};

/**
 * Builds an app whose user routes use fake services.
 *
 * @param actor - Actor the token resolves to, `null`, or `"rate_limited"`.
 * @returns The app, the fake collection reads, and the cleanup spies.
 */
function setup(actor: UploadActor | "rate_limited" | null = staff) {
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
      collections,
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
