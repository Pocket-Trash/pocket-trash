import { isNotFound } from "@tanstack/react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Controls the `maker-map` flag in route tests. */
const isMakerMapEnabled = vi.hoisted(() => vi.fn());
/** Supplies located makers to route tests. */
const listPublicMakerPins = vi.hoisted(() => vi.fn());
/** Supplies product types to route tests. */
const listCatalogProductTypes = vi.hoisted(() => vi.fn());

vi.mock("@/lib/feature-flags", () => ({ isMakerMapEnabled }));
vi.mock("@/lib/catalog-api", () => ({
  listCatalogProductTypes,
  listPublicMakerPins,
}));
vi.mock("@/pages/maker-map-page", () => ({
  /**
   * Renders an empty maker map test double.
   *
   * @returns No rendered output.
   */
  MakerMapPage: () => null,
}));

import { Route } from "./makers.map";

describe("maker map route", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is not found while the maker-map flag is off", async () => {
    const beforeLoad = Route.options.beforeLoad;
    if (!beforeLoad) throw new Error("The maker map route has no flag check.");

    isMakerMapEnabled.mockResolvedValueOnce(false);
    const error = await Promise.resolve(beforeLoad({} as never)).catch(
      (reason: unknown) => reason,
    );
    expect(isNotFound(error)).toBe(true);

    isMakerMapEnabled.mockResolvedValueOnce(true);
    await expect(beforeLoad({} as never)).resolves.toBeUndefined();
  });

  it("loads the pins and product types together", async () => {
    const loader = Route.options.loader;
    if (typeof loader !== "function") {
      throw new Error("The maker map route has no loader.");
    }
    const pins = [{ slug: "grimsmo" }];
    const productTypes = [{ slug: "pen" }];
    listPublicMakerPins.mockResolvedValueOnce(pins);
    listCatalogProductTypes.mockResolvedValueOnce(productTypes);

    await expect(loader({} as never)).resolves.toEqual({ pins, productTypes });
  });
});
