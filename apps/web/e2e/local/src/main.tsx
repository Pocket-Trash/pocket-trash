import type { PublicMakerPin } from "@package/services";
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
import { mapMakerFixtures } from "@/components/maker-map-fixtures";
import { PaginatedCards } from "@/components/paginated-cards";
import { markHydrated } from "@/lib/hydration-marker";
import { parseMakerMapSearch } from "@/lib/maker-map";
import {
  isCanonicalMakerSearch,
  parseMakerDetailSearch,
  withMakerPage,
} from "@/lib/maker-pagination";
import { MakerMapPage } from "@/pages/maker-map-page";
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

/** Country codes for the fixtures' country names. */
const countryCodes: Record<string, string> = {
  Belgium: "BE",
  Canada: "CA",
  China: "CN",
  Japan: "JP",
  "New Zealand": "NZ",
  "South Africa": "ZA",
  "United Kingdom": "GB",
  "United States": "US",
};

/** The map fixtures as the pins endpoint returns them. */
const pins: PublicMakerPin[] = mapMakerFixtures.map(
  ({ place, productTypes, ...maker }) => {
    const [city = null, country = ""] = place.split(", ");
    return {
      ...maker,
      city,
      countryCode: countryCodes[country] ?? "US",
      productTypes: [...productTypes],
      region: null,
    };
  },
);

/** Maker map page with fixture pins, as `/makers/map` renders it. */
const makerMapRoute = createRoute({
  /**
   * Resolves the parent route for the maker map fixture.
   *
   * @returns The harness root route.
   */
  getParentRoute: () => rootRoute,
  path: "/makers/map",
  validateSearch: parseMakerMapSearch,
  component: MakerMapHarness,
});

/** Complete route tree for the local regression harness. */
const routeTree = rootRoute.addChildren([makerMapRoute, makerRoute]);
/** Browser router under test. */
const router = createRouter({ routeTree });

/**
 * Runs the production map page with its URL writes through a real browser
 * router, with fixture pins and no search server.
 *
 * @returns The maker map fixture.
 */
function MakerMapHarness() {
  const search = makerMapRoute.useSearch();
  const navigate = useNavigate();
  return (
    <div ref={markHydrated}>
      <MakerMapPage
        directorySearch={{ items: [], status: "idle" }}
        onSearchChange={(changes) => {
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
        productTypes={[
          {
            id: 1,
            imageAlt: "",
            imageUrl: "",
            isPartOrAccessory: false,
            name: "Pen",
            slug: "pen",
          },
          {
            id: 2,
            imageAlt: "",
            imageUrl: "",
            isPartOrAccessory: false,
            name: "Slider",
            slug: "slider",
          },
        ]}
        search={search}
        query={search.q ?? ""}
      />
    </div>
  );
}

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
