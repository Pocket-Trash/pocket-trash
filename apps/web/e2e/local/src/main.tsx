import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  redirect,
  useNavigate,
} from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MakerMap } from "@/components/maker-map";
import { mapMakerFixtures } from "@/components/maker-map-fixtures";
import { PaginatedCards } from "@/components/paginated-cards";
import { markHydrated } from "@/lib/hydration-marker";
import {
  isCanonicalMakerSearch,
  parseMakerDetailSearch,
  withMakerPage,
} from "@/lib/maker-pagination";
import "@/styles.css";

/** Deterministic products spanning three mobile pages. */
const products = Array.from(
  { length: 17 },
  (_value, index) => `Product ${index + 1}`,
);

/** Root route for the local regression harness. */
const rootRoute = createRootRoute({ component: Outlet });
/** Maker route that mirrors production search and loader timing. */
const makerRoute = createRoute({
  /**
   * Resolves the parent route for the maker fixture.
   *
   * @returns The harness root route.
   */
  getParentRoute: () => rootRoute,
  path: "/makers/$slug",
  validateSearch: parseMakerDetailSearch,
  /**
   * Canonicalizes maker pagination search parameters before loading.
   *
   * @param context - Router pre-load context.
   * @param context.location - Current browser location.
   * @param context.params - Parsed maker parameters.
   * @param context.search - Parsed pagination search.
   * @returns No value when the search is canonical.
   * @throws A replacement redirect for noncanonical search.
   */
  beforeLoad: ({ location, params, search }) => {
    if (!isCanonicalMakerSearch(location.searchStr, search)) {
      throw redirect({
        params,
        replace: true,
        search,
        to: "/makers/$slug",
      });
    }
  },
  /**
   * Loads deterministic products after an asynchronous boundary.
   *
   * @returns Products used by the pagination regression.
   */
  loader: async () => {
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 25);
    });
    return products;
  },
  component: MakerPaginationHarness,
});

/** Maker map with fixture makers, as `/makers/map` renders it. */
const makerMapRoute = createRoute({
  /**
   * Resolves the parent route for the maker map fixture.
   *
   * @returns The harness root route.
   */
  getParentRoute: () => rootRoute,
  path: "/makers/map",
  /**
   * Renders the map around Grimsmo at full zoom.
   *
   * @returns The maker map fixture.
   */
  component: () => (
    <main ref={markHydrated}>
      <MakerMap
        initialView={{ latitude: 43.22, longitude: -79.76, zoom: 8 }}
        makers={mapMakerFixtures}
        productTypes={[
          { name: "Pen", slug: "pen" },
          { name: "Slider", slug: "slider" },
        ]}
      />
    </main>
  ),
});

/** Complete route tree for the local regression harness. */
const routeTree = rootRoute.addChildren([makerMapRoute, makerRoute]);
/** Browser router under test. */
const router = createRouter({ routeTree });

/**
 * Runs the production maker pagination component through a real browser router.
 *
 * @returns The deterministic, non-mutating regression fixture.
 */
function MakerPaginationHarness() {
  const search = makerRoute.useSearch();
  const { slug } = makerRoute.useParams();
  const loadedProducts = makerRoute.useLoaderData() as unknown as string[];
  const navigate = useNavigate();

  return (
    <main ref={markHydrated}>
      <h1>Maker pagination regression</h1>
      <PaginatedCards
        ariaLabel="Maker products"
        getItemKey={(item) => item}
        items={loadedProducts}
        onPageChange={(page, options) => {
          void navigate({
            params: { slug },
            replace: options.replace,
            search: withMakerPage(search, "productsPage", page),
            to: "/makers/$slug",
          });
        }}
        page={(search.productsPage ?? 1) - 1}
        widePageSize={16}
      >
        {(items) => (
          <ul aria-label="Products">
            {items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        )}
      </PaginatedCards>
    </main>
  );
}

/** DOM mount point for the local regression harness. */
const container = document.querySelector("#root");
if (!container) throw new Error("Missing local regression harness root.");

createRoot(container).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
