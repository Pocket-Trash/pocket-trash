import {
  createFileRoute,
  getRouteApi,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { loadDirectorySearch } from "@/lib/directory-search";
import { type MakerMapSearch, parseMakerMapSearch } from "@/lib/maker-map";
import { canCommitSearch } from "@/lib/search-navigation";
import { MakerMapPage } from "@/pages/maker-map-page";

/** The map layout route, which holds the makers and product types. */
const mapRoute = getRouteApi("/makers/map");

/** Shows located makers on a world map, with the search for `q`. */
export const Route = createFileRoute("/makers/map/")({
  /**
   * Keys the search by its text only, so types and view changes reuse it.
   *
   * @param context - Route context.
   * @param context.search - The canonical search.
   * @returns Loader dependencies.
   */
  loaderDeps: ({ search }) => ({ q: search.q ?? "" }),
  /**
   * Loads the directory search for `q`.
   *
   * @param context - Loader context.
   * @param context.abortController - Cancels the search.
   * @param context.deps - The search text.
   * @returns Search results for `q`.
   * @rejects Never; a failed search returns an error status.
   */
  loader: async ({ abortController, deps }) => ({
    directorySearch: await loadDirectorySearch(
      deps.q,
      "makers",
      abortController.signal,
    ),
  }),
  // Drop a search once another replaces it, so a failed one runs again.
  gcTime: 0,
  pendingMs: Infinity,
  shouldReload: false,
  component: MakerMapRoute,
});

/**
 * Renders the maker map route.
 *
 * @returns The maker map page.
 */
function MakerMapRoute() {
  const { pins, productTypes } = mapRoute.useLoaderData();
  const { directorySearch } = Route.useLoaderData();
  const search = Route.useSearch();
  const query = useRouterState({
    /**
     * Reads the query from the router's location, which moves to a new search
     * before its results load; the shown query once the location leaves.
     *
     * @param state - Router state.
     * @returns The query the search box shows.
     */
    select: (state) =>
      (state.location.pathname === "/makers/map"
        ? (state.location.search as MakerMapSearch).q
        : search.q) ?? "",
  });
  const navigate = useNavigate();
  const router = useRouter();
  return (
    <MakerMapPage
      directorySearch={directorySearch}
      onSearchChange={(changes: MakerMapSearch) => {
        if (!canCommitSearch(router, Route.id)) return;
        void navigate({
          replace: true,
          resetScroll: false,
          /**
           * Merges the changes into the latest location, which may hold a
           * search still loading.
           *
           * @param previous - The latest search.
           * @returns The next canonical search.
           */
          search: (previous) =>
            parseMakerMapSearch({ ...previous, ...changes }),
          to: "/makers/map",
        });
      }}
      pins={pins}
      productTypes={productTypes}
      query={query}
      search={search}
    />
  );
}
