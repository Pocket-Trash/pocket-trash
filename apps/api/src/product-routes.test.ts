import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { maxProductsPerDay } from "./product-routes.js";
import { product, staff } from "./user-routes.fixtures.js";
import type { UserRuntime, UserServices } from "./user-routes.js";

/** Bearer header for the fake authenticated user. */
const headers = { authorization: "Bearer token" };

/** A slider magnet configuration the client must send back on edit. */
const slider = { sideA: ["north"], sideB: null };

/** A valid new spinner, as the web product form sends it. */
const body = {
  bearing: "",
  buttonDiameter: null,
  compatibleButtonId: null,
  description: "",
  diameter: null,
  finishOptions: [],
  includedInsertProductId: null,
  includedPlateProductId: null,
  length: null,
  magnetLayout: null,
  makerId: 4,
  materialAssignments: [
    { materials: [{ materialId: 6, materialSpecificId: null }], weight: null },
  ],
  name: "Blue Orbit",
  productLinks: [],
  productTypeSlug: "spinner",
  spinDiameter: null,
  thickness: null,
  thicknessWithButton: null,
  usesInserts: null,
  weight: null,
  width: null,
};

/** A valid spinner edit: an edit names every field it would otherwise clear. */
const edit: Record<string, unknown> = {
  ...body,
  aliases: [],
  compatiblePartProductIds: [],
  magnetConfiguration: null,
  refillCompatibility: [],
};

/**
 * Builds the app with fake catalog and trends services.
 *
 * @param options - Products created today and similar products to report.
 * @returns App and service fakes.
 */
function setup(
  options: {
    /** Products the user created in the last day. */
    createdToday?: number;
    /** Similar products the search finds. */
    similar?: {
      /** Review state. */
      approvalStatus: string;
      /** Product ID. */
      id: number;
      /** Product name. */
      name: string;
      /** Product slug. */
      slug: string;
    }[];
  } = {},
) {
  const catalog = {
    countProductsCreatedSince: vi.fn(async () => options.createdToday ?? 0),
    createProduct: vi.fn(
      async (input: {
        /** Proposed name. */
        name: string;
      }) => {
        if (input.name === "Bad insert")
          throw new Error("Included insert must be a slider insert.");
        if (input.name === "Bad maker")
          throw new Error("Failed query.", {
            cause: Object.assign(new Error("violates foreign key"), {
              code: "23503",
            }),
          });
        if (input.name === "Server fault") throw new TypeError("fetch failed");
        if (input.name === "Saved")
          throw new Error("Failed to load created product.");
        return product;
      },
    ),
    deleteProduct: vi.fn(
      async (input: {
        /** Product to delete. */
        productId: number;
      }) => {
        if (input.productId === 7)
          throw new Error("Failed query.", {
            cause: Object.assign(new Error("violates foreign key"), {
              code: "23503",
            }),
          });
        return input.productId !== 6;
      },
    ),
    findSimilarProducts: vi.fn(async () => options.similar ?? []),
    listImageTrash: vi.fn(async () => [
      {
        contentType: "image/png",
        createdAt: new Date("2026-12-01T00:00:00.000Z"),
        deletedAt: new Date("2026-12-02T00:00:00.000Z"),
        fileName: "side.png",
        id: 11,
        objectPath: "products/side.png",
        ownerClerkId: "user_staff",
        position: 0,
        size: 10,
        targetId: 5,
        targetName: "Blue Orbit",
        targetType: "product",
        url: "https://cdn.example/side.png",
      },
    ]),
    listProducts: vi.fn(async () => [
      { diameter: { unit: "in" as const, value: 0.5 }, id: 30 },
    ]),
    listSlugs: vi.fn(async () => ["blue-orbit"]),
    restoreImage: vi.fn(async () => {}),
    setVisibility: vi.fn(async () => {}),
    softDeleteImage: vi.fn(async () => {}),
    updateProduct: vi.fn(
      async (input: {
        /** Product to edit. */
        productId: number;
      }) => {
        if (input.productId === 99) throw new Error("Product does not exist.");
        if (input.productId === 98)
          throw new Error("Color effect does not exist.");
        return { ...product, magnetConfiguration: slider };
      },
    ),
  };
  const trends = { refreshPublicCollectionItemTrends: vi.fn(async () => {}) };
  const runtime: UserRuntime = {
    authenticate: vi.fn(async () => staff),
    services: {
      catalog: catalog as unknown as UserServices["catalog"],
      collections: {} as UserServices["collections"],
      feedback: {} as UserServices["feedback"],
      notifications: {} as UserServices["notifications"],
      trends: trends as unknown as UserServices["trends"],
      resources: {} as UserServices["resources"],
      search: {} as UserServices["search"],
      userSettings: {} as UserServices["userSettings"],
      users: {} as UserServices["users"],
    },
  };
  return { app: createApp({ userRuntime: runtime }), catalog, trends };
}

/**
 * Sends a JSON request.
 *
 * @param app - App under test.
 * @param method - HTTP method.
 * @param path - Path under the API prefix.
 * @param json - Request body.
 * @returns The response.
 */
function send(
  app: ReturnType<typeof setup>["app"],
  method: string,
  path: string,
  json?: unknown,
) {
  return app.request(`/api/v0${path}`, {
    body: json === undefined ? undefined : JSON.stringify(json),
    headers: { ...headers, "content-type": "application/json" },
    method,
  });
}

describe("product routes", () => {
  it("returns similar products instead of creating a likely duplicate", async () => {
    const similar = [
      { approvalStatus: "approved", id: 5, name: "Blue Orbit", slug: "blue" },
    ];
    const { app, catalog } = setup({ similar });
    const response = await send(app, "POST", "/catalog/products", body);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "similar", similar });
    expect(catalog.findSimilarProducts).toHaveBeenCalledWith(
      expect.objectContaining({
        makerId: 4,
        name: "Blue Orbit",
        productTypeSlug: "spinner",
        viewer: expect.objectContaining({ role: "user" }),
      }),
    );
    expect(catalog.createProduct).not.toHaveBeenCalled();
  });

  it("creates the product once the caller confirms it", async () => {
    const { app, catalog } = setup({
      similar: [{ approvalStatus: "approved", id: 5, name: "x", slug: "x" }],
    });
    const response = await send(app, "POST", "/catalog/products", {
      ...body,
      confirmed: true,
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id: product.id });
    expect(catalog.createProduct).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: expect.objectContaining({ role: "user" }),
        makerId: 4,
        slug: "blue-orbit-2",
      }),
    );
  });

  it("accepts a compatible button whose diameter matches", async () => {
    const { app } = setup();
    /**
     * Creates a spinner that names button 30 at a diameter.
     *
     * @param value - Button diameter in millimetres.
     * @returns The response.
     */
    const create = (value: number) =>
      send(app, "POST", "/catalog/products", {
        ...body,
        buttonDiameter: { unit: "mm", value },
        compatibleButtonId: 30,
        confirmed: true,
      });
    // 12.7 mm is the stored 0.5 in.
    expect((await create(12.7)).status).toBe(201);
    expect((await create(13)).status).toBe(400);
  });

  it("stops creating products at the daily limit", async () => {
    const { app, catalog } = setup({ createdToday: maxProductsPerDay });
    const response = await send(app, "POST", "/catalog/products", body);
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: "daily_product_limit" });
    expect(catalog.createProduct).not.toHaveBeenCalled();
  });

  it("rejects a form that breaks a product-type rule", async () => {
    const { app } = setup();
    const response = await send(app, "POST", "/catalog/products", {
      ...body,
      productTypeSlug: "nib",
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      fieldErrors: { nib: ["web.catalog.error.required"] },
    });
  });

  it("answers request mistakes with 422 and server faults with 500", async () => {
    const { app } = setup();
    /**
     * Creates a confirmed product with a name the fake reacts to.
     *
     * @param name - Product name.
     * @returns The response.
     */
    const create = (name: string) =>
      send(app, "POST", "/catalog/products", {
        ...body,
        confirmed: true,
        name,
      });
    const insert = await create("Bad insert");
    expect(insert.status).toBe(422);
    expect(await insert.json()).toEqual({
      error: "unprocessable",
      message: "Included insert must be a slider insert.",
    });
    const maker = await create("Bad maker");
    expect(maker.status).toBe(422);
    expect(await maker.json()).toEqual({
      error: "unprocessable",
      message: "invalid_reference",
    });
    expect((await create("Server fault")).status).toBe(500);
    // The product was saved; a 422 would invite a duplicate retry.
    expect((await create("Saved")).status).toBe(500);
    // A missing lookup is not a missing product.
    const lookup = await send(app, "PUT", "/catalog/products/98", edit);
    expect(lookup.status).toBe(422);
  });

  it("requires the fields an edit would otherwise clear", async () => {
    const { app, catalog } = setup();
    for (const field of [
      "aliases",
      "compatiblePartProductIds",
      "magnetConfiguration",
      "refillCompatibility",
    ]) {
      const partial = { ...edit };
      delete partial[field];
      const response = await send(app, "PUT", "/catalog/products/5", partial);
      expect(response.status, field).toBe(400);
    }
    expect(catalog.updateProduct).not.toHaveBeenCalled();
  });

  it("edits a product and refreshes item trends", async () => {
    const { app, catalog, trends } = setup();
    const response = await send(app, "PUT", "/catalog/products/5", edit);
    expect(response.status).toBe(200);
    // Clients read back what an edit must resend.
    expect(await response.json()).toMatchObject({
      magnetConfiguration: slider,
      mechanismId: null,
    });
    expect(catalog.updateProduct).toHaveBeenCalledWith(
      expect.objectContaining({ productId: 5 }),
    );
    expect(catalog.findSimilarProducts).not.toHaveBeenCalled();
    expect(trends.refreshPublicCollectionItemTrends).toHaveBeenCalled();
    const missing = await send(app, "PUT", "/catalog/products/99", edit);
    expect(missing.status).toBe(404);
  });

  it("changes visibility and deletes unreferenced products", async () => {
    const { app, catalog } = setup();
    const visibility = await send(
      app,
      "PUT",
      "/catalog/products/5/visibility",
      {
        isPrivate: true,
      },
    );
    expect(visibility.status).toBe(204);
    expect(catalog.setVisibility).toHaveBeenCalledWith(
      expect.objectContaining({ isPrivate: true, productId: 5 }),
    );
    const deleted = await send(app, "DELETE", "/catalog/products/5", {
      confirmed: true,
    });
    expect(deleted.status).toBe(204);
    const referenced = await send(app, "DELETE", "/catalog/products/6", {
      confirmed: true,
    });
    expect(referenced.status).toBe(409);
    // A restrict foreign key the service's own check misses also means "in use".
    const restricted = await send(app, "DELETE", "/catalog/products/7", {
      confirmed: true,
    });
    expect(restricted.status).toBe(409);
    expect(await restricted.json()).toEqual({
      error: "conflict",
      message: "in_use",
    });
  });

  it("lists image trash without account IDs and restores an image", async () => {
    const { app, catalog } = setup();
    const trash = await send(app, "GET", "/catalog/images/trash");
    const text = await trash.text();
    expect(text).not.toContain("user_staff");
    expect(text).not.toContain("objectPath");
    expect(JSON.parse(text)).toMatchObject([
      { id: 11, targetId: 5, targetType: "product" },
    ]);
    const deleted = await send(app, "DELETE", "/catalog/images/product/11", {});
    expect(deleted.status).toBe(204);
    expect(catalog.softDeleteImage).toHaveBeenCalledWith(
      expect.objectContaining({ imageId: 11, targetType: "product" }),
    );
    const restored = await send(
      app,
      "POST",
      "/catalog/images/product/11/restore",
      {},
    );
    expect(restored.status).toBe(204);
    expect(catalog.restoreImage).toHaveBeenCalledWith(
      expect.objectContaining({ imageId: 11, targetType: "product" }),
    );
  });
});
