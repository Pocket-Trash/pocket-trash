import { beforeEach, describe, expect, it, vi } from "vitest";
import { collectionFixture } from "@/pages/catalog-test-fixtures";
import { nibItemDefaults } from "@/pages/fountain-pen-collection";
import {
  fountainCatalogOptions,
  fountainPenFixture,
  jowoNibFixture,
} from "@/pages/fountain-pen-test-fixtures";

/** Authenticated server context supplied to the real edit-route adapter. */
const mocks = vi.hoisted(() => ({
  getCollectionEditData: vi.fn(),
  getCatalogOptions: vi.fn(),
}));
vi.mock("@/lib/catalog-api", () => mocks);
vi.mock("@/pages/catalog-form-pages", () => ({
  /** Keeps the loader regression independent of rendering.
   * @returns No mounted page.
   */
  CollectionEditPage: () => null,
}));

import { Route } from "./collections.edit.$collectionItemId";

describe("collection item edit route", () => {
  beforeEach(() => vi.resetAllMocks());

  it("passes the authorized catalog and owned choices to the live editor", async () => {
    const catalogProducts = [fountainPenFixture, jowoNibFixture];
    const ownedItems = [
      {
        ...collectionFixture(80, jowoNibFixture, 1013),
        nib: nibItemDefaults(jowoNibFixture),
      },
    ];
    mocks.getCollectionEditData.mockResolvedValue({
      item: collectionFixture(42, fountainPenFixture, 1003),
      product: fountainPenFixture,
      assemblyMoveItemCount: 1,
      catalogProducts,
      ownedItems,
      buttonProducts: [],
      ownedButtons: [],
      ownedSliderComponents: [],
      collections: [],
    });
    mocks.getCatalogOptions.mockResolvedValue(fountainCatalogOptions);
    const loader = Route.options.loader;
    if (typeof loader !== "function") throw new Error("Missing edit loader.");
    const data = await loader({ params: { collectionItemId: 42 } } as never);
    expect(data.catalogProducts).toBe(catalogProducts);
    expect(data.ownedItems).toBe(ownedItems);
    expect(data.options).toBe(fountainCatalogOptions);
  });
});
