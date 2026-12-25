import { formatTranslation } from "@pocket-trash/localizations";
import { createFileRoute, notFound } from "@tanstack/react-router";
import {
  listCatalogProductTypes,
  listPublicMakerPins,
} from "@/lib/catalog-api";
import { isMakerMapEnabled } from "@/lib/feature-flags";
import { MakerMapPage } from "@/pages/maker-map-page";

/** Shows located makers on a world map, behind the `maker-map` flag. */
export const Route = createFileRoute("/makers/map")({
  /**
   * Hides the page unless the `maker-map` flag is on for this visitor.
   *
   * @rejects When the flag is off, or flag evaluation fails.
   */
  beforeLoad: async () => {
    if (!(await isMakerMapEnabled())) throw notFound();
  },
  /**
   * Loads located makers and product type names.
   *
   * @returns Pins and product types.
   * @rejects When the pins or product types cannot be loaded.
   */
  loader: async () => {
    const [pins, productTypes] = await Promise.all([
      listPublicMakerPins(),
      listCatalogProductTypes(),
    ]);
    return { pins, productTypes };
  },
  component: MakerMapRoute,
  /**
   * Builds document metadata for the maker map.
   *
   * @returns Metadata emitted for the route.
   */
  head: () => ({
    meta: [{ title: formatTranslation("web.makers.map.title") }],
  }),
});

/**
 * Renders the maker map route.
 *
 * @returns The maker map page.
 */
function MakerMapRoute() {
  const { pins, productTypes } = Route.useLoaderData();
  return <MakerMapPage pins={pins} productTypes={productTypes} />;
}
