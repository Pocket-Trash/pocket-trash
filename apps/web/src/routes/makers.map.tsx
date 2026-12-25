import { formatTranslation } from "@pocket-trash/localizations";
import {
  createFileRoute,
  defaultParseSearch,
  notFound,
  redirect,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import {
  listCatalogProductTypes,
  listPublicMakerPins,
} from "@/lib/catalog-api";
import { loadDirectorySearch } from "@/lib/directory-search";
import { isMakerMapEnabled } from "@/lib/feature-flags";
import {
  isCanonicalMakerMapSearch,
  type MakerMapSearch,
  parseMakerMapSearch,
} from "@/lib/maker-map";
import { canCommitSearch } from "@/lib/search-navigation";
import { MakerMapPage } from "@/pages/maker-map-page";

/** Shows located makers on a world map, behind the `maker-map` flag. */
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
   * Keys the data by search text only, so types and view changes reuse it.
   *
   * @param context - Route context.
   * @param context.search - The canonical search.
   * @returns Loader dependencies.
   */
  loaderDeps: ({ search }) => ({ q: search.q ?? "" }),
  /**
   * Checks the flag, then loads located makers, product types and the search.
   * The flag check lives here, not in `beforeLoad`, so view writes don't
   * repeat it.
   *
   * @param context - Loader context.
   * @param context.abortController - Cancels the search.
   * @param context.deps - The search text.
   * @param context.location - The location being loaded, for its types.
   * @returns Pins, product types and search results for `q`.
   * @rejects With not found while the flag is off, or a replacing redirect
   *   when the URL names unknown types.
   */
  loader: async ({ abortController, deps, location }) => {
    if (!(await isMakerMapEnabled())) throw notFound();
    const [pins, productTypes, directorySearch] = await Promise.all([
      listPublicMakerPins(),
      listCatalogProductTypes(),
      loadDirectorySearch(deps.q, "makers", abortController.signal),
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
    return { directorySearch, pins, productTypes };
  },
  pendingMs: Infinity,
  shouldReload: false,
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
  const { directorySearch, pins, productTypes } = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  return (
    <MakerMapPage
      directorySearch={directorySearch}
      onSearchChange={(next: MakerMapSearch) => {
        if (!canCommitSearch(router, Route.id)) return;
        void navigate({
          replace: true,
          resetScroll: false,
          search: next,
          to: "/makers/map",
        });
      }}
      pins={pins}
      productTypes={productTypes}
      search={search}
    />
  );
}
