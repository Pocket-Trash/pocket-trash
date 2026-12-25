import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { item, product, staff } from "./user-routes.fixtures.js";
import type { UserRuntime, UserServices } from "./user-routes.js";

/** A collection summary as the service returns it. */
const collection = {
  coverImage: null,
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
  description: null,
  id: 3,
  isAdminPrivate: false,
  isPrivate: false,
  itemCount: 1,
  name: "Desk",
  summary: null,
  updatedAt: new Date("2026-12-02T00:00:00.000Z"),
};

/** A collector as the service returns it. */
const owner = {
  collections: [collection],
  imageUrl: null,
  isProfilePublic: true,
  itemCount: 1,
  items: [item],
  publishTrends: false,
  userId: 9,
  username: "owner",
};

/** A rounded public maker location, as the service returns it. */
const location = {
  city: "Vancouver",
  countryCode: "CA",
  latitude: 49.28,
  longitude: -123.12,
  postalCode: null,
  region: "British Columbia",
  street: null,
};

/**
 * Builds an app whose public routes use fake services.
 *
 * @returns The app and the fake services.
 */
function setup() {
  const catalog = {
    getPublicMakerDetail: vi.fn(async () => null),
    listPublicMakerPins: vi.fn(async () => [
      {
        city: "Stoney Creek",
        countryCode: "CA",
        id: 4,
        latitude: 43.22,
        longitude: -79.76,
        name: "Maker",
        productTypes: ["pen"],
        region: "Ontario",
        slug: "maker",
      },
    ]),
    listProducts: vi.fn(async () => [product]),
    listPublicMakers: vi.fn(async () => [
      {
        collectionItemCount: 2,
        description: null,
        id: 4,
        // Raw queries return Postgres text, not `Date`.
        images: [
          {
            contentType: "image/png",
            createdAt: "2026-12-01 08:00:00.123456+00",
            deletedAt: null,
            fileName: "logo.png",
            id: 6,
            position: 0,
            size: 10,
            url: "https://cdn.example/logo.png",
          },
        ],
        location,
        name: "Maker",
        productCount: 3,
        rootUrl: null,
        slug: "maker",
      },
    ]),
  };
  const collections = {
    getPublicCollection: vi.fn(async () => collection),
    getPublicItem: vi.fn(async () => item),
    listCollectionItems: vi.fn(async () => [
      { ...item, ownerIsProfilePublic: true },
    ]),
    listOwners: vi.fn(async (_viewer: unknown, ownerUserId?: number) =>
      ownerUserId === undefined || ownerUserId === owner.userId ? [owner] : [],
    ),
  };
  const users = {
    getPublicByUsername: vi.fn(async () => ({
      clerkId: "user_owner",
      id: 9,
      username: "owner",
    })),
  };
  const search = { search: vi.fn(async () => ({ counts: {}, items: [] })) };
  const runtime: UserRuntime = {
    authenticate: vi.fn(async () => staff),
    services: {
      catalog: catalog as unknown as UserServices["catalog"],
      collections: collections as unknown as UserServices["collections"],
      notifications: {} as UserServices["notifications"],
      resources: {} as UserServices["resources"],
      search: search as unknown as UserServices["search"],
      userSettings: {} as UserServices["userSettings"],
      feedback: {} as UserServices["feedback"],
      trends: {} as UserServices["trends"],
      users: users as unknown as UserServices["users"],
    },
  };
  return {
    app: createApp({ userRuntime: runtime }),
    catalog,
    collections,
    search,
  };
}

/** Headers that carry a test session token. */
const headers = { authorization: "Bearer token" };

/**
 * Reads a JSON body.
 *
 * @param response - Response to read.
 * @returns The parsed body.
 */
const json = async (response: Response) =>
  (await response.json()) as Record<string, unknown>;

describe("public browsing routes", () => {
  it("lists collectors with collections but no items", async () => {
    const { app, collections } = setup();
    const response = await app.request("/api/v0/collectors", { headers });
    expect(response.status).toBe(200);
    const [collector] = (await response.json()) as Record<string, unknown>[];
    expect(collector).not.toHaveProperty("items");
    expect(collector).toMatchObject({
      collections: [{ id: 3, name: "Desk" }],
      userId: 9,
      username: "owner",
    });
    expect(collections.listOwners).toHaveBeenCalledWith(
      expect.objectContaining({ clerkId: "user_staff", role: "user" }),
    );
  });

  it("returns a collector's items without the owner's Clerk ID", async () => {
    const { app, collections } = setup();
    const response = await app.request("/api/v0/collectors/9", { headers });
    const body = await json(response);
    expect(JSON.stringify(body)).not.toContain("user_owner");
    expect(body.items).toMatchObject([{ collectionItemId: 7 }]);
    // Loads only this collector, not every public item on the site.
    expect(collections.listOwners).toHaveBeenCalledWith(
      expect.objectContaining({ clerkId: "user_staff" }),
      9,
    );
    expect(
      (await app.request("/api/v0/collectors/10", { headers })).status,
    ).toBe(404);
  });

  it("hides a private owner's username on one item", async () => {
    const { app, collections } = setup();
    const response = await app.request(
      "/api/v0/collectors/9/collections/3/items/7",
      { headers },
    );
    expect(await json(response)).toMatchObject({
      collectionItemId: 7,
      owner: { userId: 9, username: null },
    });
    expect(collections.getPublicItem).toHaveBeenCalledWith({
      collectionId: 3,
      collectionItemId: 7,
      ownerUserId: 9,
      viewer: expect.objectContaining({ clerkId: "user_staff" }),
    });
  });

  it("shows a public owner's username in their collection", async () => {
    const { app, collections } = setup();
    const response = await app.request("/api/v0/collectors/9/collections/3", {
      headers,
    });
    expect(await json(response)).toMatchObject({
      collection: { id: 3 },
      items: [{ owner: { userId: 9, username: "owner" } }],
    });
    expect(collections.listCollectionItems).toHaveBeenCalledWith({
      collectionId: 3,
      ownerUserId: 9,
      viewer: expect.objectContaining({ clerkId: "user_staff" }),
    });
  });

  it("returns only a public profile's username and ID", async () => {
    const { app } = setup();
    const response = await app.request("/api/v0/users/owner", { headers });
    expect(await json(response)).toEqual({ userId: 9, username: "owner" });
  });

  it("lists makers whose image dates are Postgres text", async () => {
    const { app } = setup();
    const response = await app.request("/api/v0/makers", { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject([
      {
        images: [{ createdAt: "2026-12-01T08:00:00.123Z" }],
        location,
        slug: "maker",
      },
    ]);
  });

  it("lists makers for the map, not a maker named map", async () => {
    const { app, catalog } = setup();
    const response = await app.request("/api/v0/makers/map", { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      expect.objectContaining({ productTypes: ["pen"], slug: "maker" }),
    ]);
    expect(catalog.getPublicMakerDetail).not.toHaveBeenCalled();
  });

  it("returns a maker's location, phone, links and logos", async () => {
    const { app, catalog } = setup();
    const light = { height: 64, url: "https://cdn.test/light.png", width: 180 };
    const links = [
      { kind: "website", label: "Store", url: "https://store.example" },
      { kind: "instagram", label: null, url: "https://instagram.com/maker" },
    ];
    const phone = { display: "+1 604 555 0142", e164: "+16045550142" };
    catalog.getPublicMakerDetail.mockResolvedValueOnce({
      collectionItems: [],
      description: null,
      id: 4,
      images: [],
      links,
      location,
      logo: {
        dark: null,
        light: { ...light, objectPath: "images/makers/4/light.png" },
      },
      name: "Maker",
      phone,
      products: [],
      rootUrl: null,
      slug: "maker",
    } as never);
    const response = await app.request("/api/v0/makers/maker", { headers });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ links, location, phone, slug: "maker" });
    expect(body.logo).toEqual({ dark: null, light });
  });

  it("returns 404 for an unknown maker", async () => {
    const { app } = setup();
    const response = await app.request("/api/v0/makers/nobody", { headers });
    expect(response.status).toBe(404);
  });

  it("lists every product of a type", async () => {
    const { app, catalog } = setup();
    const response = await app.request("/api/v0/products/spinner", {
      headers,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject([{ id: product.id }]);
    expect(catalog.listProducts).toHaveBeenCalledWith(
      "spinner",
      expect.objectContaining({ clerkId: "user_staff" }),
    );
  });

  it("searches public records as the search page does", async () => {
    const { app, search } = setup();
    await app.request("/api/v0/search?query=blue&group=makers", { headers });
    expect(search.search).toHaveBeenCalledWith({
      group: "makers",
      page: 1,
      query: "blue",
      surface: "page",
    });
  });
});
