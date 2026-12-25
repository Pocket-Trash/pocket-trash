import { formatTranslation } from "@pocket-trash/localizations";
import {
  createFileRoute,
  defaultParseSearch,
  notFound,
  redirect,
} from "@tanstack/react-router";
import {
  listCatalogProductTypes,
  listPublicMakerPins,
} from "@/lib/catalog-api";
import { isMakerMapEnabled } from "@/lib/feature-flags";
import {
  isCanonicalMakerMapSearch,
  parseMakerMapSearch,
} from "@/lib/maker-map";

/**
 * Loads the maker map's makers and product types once per visit, behind the
 * `maker-map` flag. The index route below it loads the search for `q`.
 */
export const Route = createFileRoute("/makers/map")({
  validateSearch: parseMakerMapSearch,
  /**
   * Replaces any other form of the search with its canonical one: sorted
   * types, a rounded whole view, no unknown keys.
   *
   * @param context - Route location.
   * @param context.location - The location being loaded.
   * @throws A replacing redirect when the URL isn't canonical.
   */
  beforeLoad: ({ location }) => {
    const raw = defaultParseSearch(location.searchStr);
    if (!isCanonicalMakerMapSearch(raw))
      throw redirect({
        replace: true,
        search: parseMakerMapSearch(raw),
        to: "/makers/map",
      });
  },
  /**
   * Checks the flag, then loads located makers and product types. With no
   * loader deps and `shouldReload: false`, searches, filters and view writes
   * reuse this data, and the flag check doesn't repeat.
   *
   * @param context - Loader context.
   * @param context.location - The location being loaded, for its types.
   * @returns Pins and product types.
   * @rejects With not found while the flag is off, or a replacing redirect
   *   when the URL names unknown types.
   */
  loader: async ({ location }) => {
    if (!(await isMakerMapEnabled())) throw notFound();
    const [pins, productTypes] = await Promise.all([
      listPublicMakerPins(),
      listCatalogProductTypes(),
    ]);
    const search = parseMakerMapSearch(location.search);
    const known = new Set(
      productTypes
        .filter(({ isPartOrAccessory }) => !isPartOrAccessory)
        .map(({ slug }) => slug),
    );
    const types = search.types
      ?.split(",")
      .filter((slug) => known.has(slug))
      .join(",");
    if (types !== search.types)
      throw redirect({
        replace: true,
        search: parseMakerMapSearch({ ...search, types }),
        to: "/makers/map",
      });
    return { pins, productTypes };
  },
  pendingMs: Infinity,
  shouldReload: false,
  /**
   * Builds document metadata for the maker map.
   *
   * @returns Metadata emitted for the route.
   */
  head: () => ({
    meta: [{ title: formatTranslation("web.makers.map.title") }],
  }),
});
