import {
  CollectionRuleError,
  type UploadActor,
  UploadSessionError,
  type UserCollectionItem,
  type UserCollectionSummary,
} from "@package/services";
import { describe, expect, it, vi } from "vitest";
import { createApp, openApiJsonPath } from "./app.js";
import { item, staff } from "./user-routes.fixtures.js";
import type { UserRuntime, UserServices } from "./user-routes.js";
import { maxWriteBodyBytes } from "./user-write-routes.js";

/** A collection the signed-in user owns. */
const collection: UserCollectionSummary = {
  coverImage: null,
  coverImages: [],
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  description: "Saved description",
  id: 3,
  isAdminPrivate: false,
  isPrivate: true,
  itemCount: 1,
  name: "Desk",
  ownerUserId: 9,
  summary: "Saved summary",
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

/** A sold item whose only ownership period, 4, ended in a sale. */
const soldItem = {
  ...item,
  metadata: {
    ...item.metadata,
    statuses: { private: ["sold"], public: [] },
  },
  ownershipPeriods: item.ownershipPeriods?.map((period) => ({
    ...period,
    effectiveEndDate: "2026-03-01",
    exitReason: "sale",
  })),
} as unknown as UserCollectionItem;

/** A fountain pen with saved materials. */
const fountainPen = {
  ...item,
  productTypeSlug: "fountain-pen",
} as unknown as UserCollectionItem;

/** Valid item metadata with both price keys. */
const metadata = {
  pricePaid: null,
  priceSold: null,
  statuses: { private: [], public: ["favorite"] },
};

/**
 * Builds an app whose write routes use fake services.
 *
 * @param saved - Item the owner reads back.
 * @returns The app and its service fakes.
 */
function setup(saved: UserCollectionItem = item) {
  const collections = {
    addProduct: vi.fn(
      async (
        input: Parameters<UserServices["collections"]["addProduct"]>[0],
      ) =>
        input.confirmed
          ? {
              collectionId: 3,
              collectionItemId: 8,
              status: "added" as const,
            }
          : { duplicateCounts: { 5: 1 }, status: "duplicate" as const },
    ),
    createCollection: vi.fn(async () => collection),
    deleteCollection: vi.fn(async () => {}),
    deleteItem: vi.fn(async () => {}),
    getOwnedCollection: vi.fn(async (_actor: UploadActor, id: number) =>
      id === collection.id ? collection : null,
    ),
    getOwnedItem: vi.fn(async (_actor: UploadActor, id: number) =>
      id === saved.collectionItemId ? saved : null,
    ),
    updateCollection: vi.fn(
      async (input: {
        /** Collection to edit. */
        collectionId: number;
      }) => {
        if (input.collectionId !== 3)
          throw new CollectionRuleError(
            "not_found",
            "Collection does not exist.",
          );
        return collection;
      },
    ),
    updateItem: vi.fn(async () => {}),
  };
  const catalog = { selectCollectionCover: vi.fn(async () => {}) };
  const runtime: UserRuntime = {
    authenticate: vi.fn(async () => staff),
    close: vi.fn(async () => {}),
    services: {
      catalog: catalog as unknown as UserServices["catalog"],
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
  /**
   * Sends one JSON request.
   *
   * @param method - HTTP method.
   * @param path - Path under the API prefix.
   * @param body - JSON body.
   * @returns The response.
   */
  const send = (method: string, path: string, body?: unknown) =>
    createApp({ userRuntime: runtime }).request(`/api/v0${path}`, {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method,
    });
  return { catalog, collections, send };
}

describe("user write routes", () => {
  it("creates a collection as a regular user", async () => {
    const { collections, send } = setup();
    const response = await send("POST", "/collections", {
      description: null,
      isPrivate: false,
      name: "Desk",
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id: 3, name: "Desk" });
    expect(collections.createCollection).toHaveBeenCalledWith(
      expect.objectContaining({ actor: { ...staff, role: "user" } }),
    );
  });

  it("leaves omitted collection fields out of the edit", async () => {
    const { collections, send } = setup();
    const response = await send("PATCH", "/collections/3", { name: "Shelf" });
    expect(response.status).toBe(200);
    expect(collections.updateCollection).toHaveBeenCalledWith({
      actor: { ...staff, role: "user" },
      collectionId: 3,
      name: "Shelf",
    });
  });

  it("returns 404 for another user's collection", async () => {
    const { collections, send } = setup();
    expect((await send("PATCH", "/collections/4", { name: "X1" })).status).toBe(
      404,
    );
    expect(
      (
        await send("DELETE", "/collections/4", {
          confirmed: true,
          destinationCollectionId: null,
        })
      ).status,
    ).toBe(404);
    expect(collections.deleteCollection).not.toHaveBeenCalled();
  });

  it("deletes a collection only when confirmed", async () => {
    const { collections, send } = setup();
    expect(
      (await send("DELETE", "/collections/3", { destinationCollectionId: 5 }))
        .status,
    ).toBe(400);
    const response = await send("DELETE", "/collections/3", {
      confirmed: true,
      destinationCollectionId: 5,
    });
    expect(response.status).toBe(204);
    expect(collections.deleteCollection).toHaveBeenCalledWith(
      expect.objectContaining({ collectionId: 3, destinationCollectionId: 5 }),
    );
  });

  it("sets a collection cover", async () => {
    const { catalog, send } = setup();
    const response = await send("PUT", "/collections/3/cover", {
      imageId: null,
    });
    expect(response.status).toBe(204);
    expect(catalog.selectCollectionCover).toHaveBeenCalledWith(
      expect.objectContaining({ collectionId: 3, imageId: null }),
    );
  });

  it("returns 409 for a duplicate, then adds it once confirmed", async () => {
    const { collections, send } = setup();
    const body = {
      collectionId: 3,
      displayName: "Slider",
      materialAssignmentId: 2,
      productId: 5,
      productTypeSlug: "slider",
    };
    const first = await send("POST", "/collection-items", body);
    expect(first.status).toBe(409);
    expect(await first.json()).toEqual({
      duplicateCounts: { 5: 1 },
      error: "duplicate",
    });
    const second = await send("POST", "/collection-items", {
      ...body,
      confirmed: true,
    });
    expect(second.status).toBe(201);
    expect(await second.json()).toEqual({
      collectionId: 3,
      collectionItemId: 8,
    });
    // A slider needs none of the button fields.
    expect(collections.addProduct).toHaveBeenLastCalledWith(
      expect.objectContaining({
        bearing: null,
        buttonProductId: null,
        confirmed: true,
        description: null,
      }),
    );
  });

  it("sends only the fields a PATCH names", async () => {
    const { collections, send } = setup();
    const response = await send("PATCH", "/collection-items/7", {
      displayName: "Renamed",
    });
    expect(response.status).toBe(200);
    expect(collections.updateItem).toHaveBeenCalledWith({
      actor: { ...staff, role: "user" },
      collectionItemId: 7,
      displayName: "Renamed",
    });
  });

  it("leaves the name out when a PATCH leaves it out", async () => {
    const { collections, send } = setup();
    await send("PATCH", "/collection-items/7", { description: null });
    expect(collections.updateItem).toHaveBeenCalledWith({
      actor: { ...staff, role: "user" },
      collectionItemId: 7,
      description: null,
    });
  });

  it.each([
    [
      "metadata without priceSold",
      item,
      { metadata: { pricePaid: null, statuses: metadata.statuses } },
      "metadata.priceSold",
    ],
    [
      "metadata that drops sold without reopening",
      soldItem,
      { metadata },
      "metadata.statuses",
    ],
    [
      "metadata for an older ownership period",
      item,
      {
        metadata,
        ownership: {
          effectiveEndDate: null,
          effectiveStartDate: null,
          entryReason: "unknown",
          exitReason: null,
          periodId: 3,
        },
      },
      "ownership.periodId",
    ],
    [
      "a cleared material on a spinner",
      item,
      { materialAssignmentId: null },
      "materialAssignmentId",
    ],
    [
      "a cleared material on a fountain pen without new materials",
      fountainPen,
      { materialAssignmentId: null },
      "materialAssignmentId",
    ],
    [
      "a cleared material on an installed button",
      item,
      { installedButton: { collectionItemId: 9, materialAssignmentId: null } },
      "installedButton.materialAssignmentId",
    ],
  ])("rejects %s without writing", async (_case, saved, body, field) => {
    const { collections, send } = setup(saved);
    const response = await send("PATCH", "/collection-items/7", body);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "invalid_request",
      fieldErrors: { [field]: [expect.any(String)] },
    });
    expect(collections.updateItem).not.toHaveBeenCalled();
  });

  it("undoes a sale when ownership reopens the latest period", async () => {
    const { collections, send } = setup(soldItem);
    const response = await send("PATCH", "/collection-items/7", {
      metadata,
      ownership: {
        effectiveEndDate: null,
        effectiveStartDate: null,
        entryReason: "unknown",
        exitReason: null,
        periodId: 4,
      },
    });
    expect(response.status).toBe(200);
    // The service reopens the sold period itself from metadata alone.
    expect(collections.updateItem).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          pricePaid: undefined,
          priceSold: undefined,
        }),
        ownership: undefined,
      }),
    );
  });

  it("passes ownership on when it records another exit on purpose", async () => {
    const { collections, send } = setup(soldItem);
    const ownership = {
      effectiveEndDate: "2026-03-01",
      effectiveStartDate: null,
      entryReason: "unknown",
      exitReason: "gift",
      periodId: 4,
    };
    const response = await send("PATCH", "/collection-items/7", {
      metadata,
      ownership,
    });
    expect(response.status).toBe(200);
    expect(collections.updateItem).toHaveBeenCalledWith(
      expect.objectContaining({ ownership }),
    );
  });

  it("reports a missing price key with a localization key", async () => {
    const { send } = setup();
    const response = await send("PATCH", "/collection-items/7", {
      metadata: { pricePaid: null, statuses: metadata.statuses },
    });
    expect(await response.json()).toMatchObject({
      fieldErrors: {
        "metadata.priceSold": ["web.collectionItemMetadata.saveError"],
      },
    });
  });

  it("returns 422 for a cover image that is not in the collection", async () => {
    const { catalog, send } = setup();
    catalog.selectCollectionCover.mockRejectedValueOnce(
      new UploadSessionError("invalid_request", 400),
    );
    const response = await send("PUT", "/collections/3/cover", { imageId: 99 });
    expect(response.status).toBe(422);
  });

  it("returns 404 for another user's item, even for a staff token", async () => {
    const { collections, send } = setup();
    expect(
      (await send("PATCH", "/collection-items/8", { displayName: "Mine" }))
        .status,
    ).toBe(404);
    expect(collections.updateItem).not.toHaveBeenCalled();
    expect(collections.getOwnedItem).toHaveBeenCalledWith(
      { ...staff, role: "user" },
      8,
    );
  });

  it("maps collection rule failures by kind", async () => {
    const { collections, send } = setup();
    collections.updateItem
      .mockRejectedValueOnce(new CollectionRuleError("conflict", "Taken."))
      .mockRejectedValueOnce(new CollectionRuleError("invalid", "Bad."))
      .mockRejectedValueOnce(
        new CollectionRuleError("not_found", "Product does not exist."),
      );
    /**
     * Sends the same name-only edit.
     *
     * @returns The response.
     */
    const patch = () =>
      send("PATCH", "/collection-items/7", { displayName: "X" });
    expect((await patch()).status).toBe(409);
    expect((await patch()).status).toBe(422);
    // A missing record named in the body is not the item in the path.
    expect((await patch()).status).toBe(422);
    collections.deleteItem.mockRejectedValueOnce(
      new CollectionRuleError("not_found", "Collection item does not exist."),
    );
    expect(
      (await send("DELETE", "/collection-items/9", { confirmed: true })).status,
    ).toBe(404);
  });

  it("returns 500 for an unknown error and 413 for an oversized body", async () => {
    const { collections, send } = setup();
    collections.updateItem.mockRejectedValueOnce(new Error("boom"));
    expect(
      (await send("PATCH", "/collection-items/7", { displayName: "X" })).status,
    ).toBe(500);
    const response = await send("PATCH", "/collection-items/7", {
      displayName: "x".repeat(maxWriteBodyBytes),
    });
    expect(response.status).toBe(413);
  });

  it("documents every write route with its 429", async () => {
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
      "createCollection",
      "createCollectionItem",
      "deleteCollection",
      "deleteCollectionItem",
      "setCollectionCover",
      "updateCollection",
      "updateCollectionItem",
    ]) {
      const operation = operations.find((o) => o.operationId === operationId);
      expect(operation?.responses).toHaveProperty("429");
      expect(operation?.responses).toHaveProperty("413");
    }
  });
});
