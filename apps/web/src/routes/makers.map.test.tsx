/** @vitest-environment jsdom */

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapView } from "@/lib/maker-map-projection";
import { SEARCH_QUERY_DELAY_MS } from "@/lib/search-constants";

/** Controls the `maker-map` flag. */
const isMakerMapEnabled = vi.hoisted(() => vi.fn());
/** Supplies located makers. */
const listPublicMakerPins = vi.hoisted(() => vi.fn());
/** Supplies product types. */
const listCatalogProductTypes = vi.hoisted(() => vi.fn());
/** Answers the directory search. */
const searchPublic = vi.hoisted(() => vi.fn());

vi.mock("@/lib/feature-flags", () => ({ isMakerMapEnabled }));
vi.mock("@/lib/catalog-api", () => ({
  listCatalogProductTypes,
  listPublicMakerPins,
}));
vi.mock("@/lib/search", () => ({ searchPublic }));
vi.mock("@/providers/locale-provider", () => ({
  /**
   * Supplies the English test locale.
   *
   * @returns Locale context.
   */
  useLocale: () => ({ locale: "en-US" }),
}));
vi.mock("@/components/app-shell", () => ({
  /**
   * Keeps the page without the shell's authentication chrome.
   *
   * @param props - Shell content.
   * @param props.children - The page.
   * @returns The page.
   */
  AppShell: ({
    children,
  }: {
    /** The page. */
    children: React.ReactNode;
  }) => <>{children}</>,
}));
vi.mock("@/components/maker-map", () => ({
  /**
   * Stands in for the map: a button settles a view near Toronto.
   *
   * @param props - Map properties.
   * @param props.home - Places the map fits.
   * @param props.makers - Makers shown.
   * @param props.onViewSettled - Settled view callback.
   * @returns The test double.
   */
  MakerMap: ({
    home,
    makers,
    onViewSettled,
  }: {
    /** Places the map fits. */
    home: readonly unknown[];
    /** Makers shown. */
    makers: readonly unknown[];
    /**
     * Settled view callback.
     *
     * @param view - The view.
     */
    onViewSettled: (view: MapView) => void;
  }) => (
    <div>
      <p>
        Map: {makers.length} shown, {home.length} fitted
      </p>
      <button
        onClick={() =>
          onViewSettled({ latitude: 43.65432, longitude: -79.3811, zoom: 5.26 })
        }
        type="button"
      >
        Settle
      </button>
    </div>
  ),
}));

import { Route } from "./makers.map";
import { Route as MapIndexRoute } from "./makers.map.index";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** The view the test double settles, as the URL stores it. */
const toronto = { lat: 43.654, lng: -79.381, z: 5.3 };

/**
 * Builds a router with the real map route and a stub maker page.
 *
 * @param entry - The first URL.
 * @returns The router.
 */
function createMapRouter(entry: string) {
  const rootRoute = createRootRoute({ component: Outlet });
  const mapRoute = Route.update({
    /**
     * Supplies the test root route.
     *
     * @returns The root route.
     */
    getParentRoute: () => rootRoute,
    id: "/makers/map",
    path: "/makers/map",
  } as never);
  const mapIndexRoute = MapIndexRoute.update({
    /**
     * Supplies the map layout route.
     *
     * @returns The layout route.
     */
    getParentRoute: () => mapRoute,
    id: "/",
    path: "/",
  } as never);
  const makerRoute = createRoute({
    /**
     * Supplies the test root route.
     *
     * @returns The root route.
     */
    getParentRoute: () => rootRoute,
    path: "/makers/$slug",
    /**
     * Stands in for the maker page.
     *
     * @returns A marker.
     */
    component: () => <p>Maker page</p>,
  });
  return createRouter({
    history: createMemoryHistory({ initialEntries: [entry] }),
    routeTree: rootRoute.addChildren([
      mapRoute.addChildren([mapIndexRoute as never]) as never,
      makerRoute,
    ]),
    scrollRestoration: true,
  });
}

/**
 * Waits for real timers, inside `act`.
 *
 * @param ms - Milliseconds.
 * @returns Completion.
 */
const wait = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

describe("maker map route", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    isMakerMapEnabled.mockResolvedValue(true);
    listPublicMakerPins.mockResolvedValue([
      {
        city: "Hamilton",
        countryCode: "CA",
        id: 1,
        latitude: 43.26,
        longitude: -79.87,
        name: "Hamilton Works",
        productTypes: ["pen"],
        region: "Ontario",
        slug: "hamilton-works",
      },
      {
        city: "Auckland",
        countryCode: "NZ",
        id: 2,
        latitude: -36.85,
        longitude: 174.76,
        name: "Harbour Titanium",
        productTypes: ["slider"],
        region: null,
        slug: "harbour-titanium",
      },
    ]);
    listCatalogProductTypes.mockResolvedValue([
      { isPartOrAccessory: false, name: "Pen", slug: "pen" },
      { isPartOrAccessory: false, name: "Slider", slug: "slider" },
      { isPartOrAccessory: true, name: "Clip", slug: "clip" },
    ]);
    searchPublic.mockResolvedValue({ items: [] });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  /**
   * Loads and renders a router.
   *
   * @param entry - The first URL.
   * @returns The router.
   */
  const open = async (entry: string) => {
    const router = createMapRouter(entry);
    await act(async () => {
      await router.load();
      root.render(<RouterProvider router={router} />);
    });
    return router;
  };

  /**
   * Clicks a button by its text.
   *
   * @param name - Button text.
   * @throws When no button has that text.
   */
  const click = (name: string) => {
    const button = [...container.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === name,
    );
    if (!button) throw new Error(`No ${name} button.`);
    act(() => button.click());
  };

  it("is not found while the maker-map flag is off", async () => {
    isMakerMapEnabled.mockResolvedValue(false);
    const router = await open("/makers/map");
    expect(
      router.state.matches.find(({ routeId }) => routeId === "/makers/map")
        ?.status,
    ).toBe("notFound");
    expect(listPublicMakerPins).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("Settle");
  });

  it("replaces a settled view without adding history or scrolling", async () => {
    const router = await open("/makers/map?q=works");
    const length = router.history.length;
    vi.mocked(window.scrollTo).mockClear();
    click("Settle");
    await wait(350);
    expect(router.state.location.search).toEqual({ ...toronto, q: "works" });
    expect(router.history.length).toBe(length);
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it("writes nothing when the view matches the URL", async () => {
    const router = await open("/makers/map?lat=43.654&lng=-79.381&z=5.3");
    const replace = vi.spyOn(router.history, "replace");
    click("Settle");
    await wait(350);
    expect(replace).not.toHaveBeenCalled();
  });

  it("returns to the unsaved view after opening a maker", async () => {
    const router = await open("/makers/map");
    click("Settle");
    const link = [...container.querySelectorAll("a")].find(
      (anchor) => anchor.textContent === "Hamilton Works",
    );
    await act(async () => link?.click());
    await wait(0);
    expect(container.textContent).toContain("Maker page");
    await act(async () => router.history.back());
    await wait(0);
    expect(router.state.location.pathname).toBe("/makers/map");
    expect(router.state.location.search).toEqual(toronto);
  });

  it("filters by type without reloading", async () => {
    const router = await open("/makers/map");
    expect(container.textContent).toContain("Map: 2 shown, 2 fitted");
    const slider = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Slider",
    );
    await act(async () => slider?.click());
    await wait(0);
    expect(router.state.location.search).toEqual({ types: "slider" });
    expect(container.textContent).toContain("Map: 1 shown, 2 fitted");
    expect(container.textContent).toContain("Makers shown: 1");
    expect(listPublicMakerPins).toHaveBeenCalledOnce();
  });

  it("searches places and fits the matches", async () => {
    await open("/makers/map?q=ontario");
    expect(container.textContent).toContain("Map: 1 shown, 1 fitted");
  });

  it("replaces unknown and part types", async () => {
    const router = await open("/makers/map?types=clip,lathe,pen");
    expect(router.state.location.search).toEqual({ types: "pen" });
    expect(router.history.length).toBe(1);
  });

  /**
   * Makes the next search wait until the test resolves it.
   *
   * @returns Resolves the search with no results.
   */
  const holdSearch = () => {
    /** Settles the held search; replaced once the search starts. */
    let resolve = () => {};
    searchPublic.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = () => done({ items: [] });
        }),
    );
    return () => act(async () => resolve());
  };

  it("keeps a loading search when a chip or a settled view writes", async () => {
    const router = await open("/makers/map");
    const release = holdSearch();
    act(() => {
      void router.navigate({
        replace: true,
        search: { q: "ontario" },
        to: "/makers/map",
      });
    });
    await wait(0);
    expect(container.textContent).toContain("Searching…");
    click("Slider");
    click("Settle");
    await wait(350);
    await release();
    await wait(0);
    expect(router.state.location.search).toEqual({
      ...toronto,
      q: "ontario",
      types: "slider",
    });
    expect(container.textContent).not.toContain("Searching…");
  });

  it("clears a search while it loads", async () => {
    const router = await open("/makers/map");
    const release = holdSearch();
    act(() => {
      void router.navigate({
        replace: true,
        search: { q: "harbour" },
        to: "/makers/map",
      });
    });
    await wait(0);
    const box = container.querySelector<HTMLInputElement>(
      'input[type="search"]',
    );
    expect(box?.value).toBe("harbour");
    act(() => {
      if (!box) return;
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(box, "");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await wait(SEARCH_QUERY_DELAY_MS + 50);
    await release();
    await wait(0);
    expect(router.state.location.search).toEqual({});
    expect(container.textContent).toContain("Map: 2 shown, 2 fitted");
  });

  it("loads pins, types and the flag once across searches", async () => {
    const router = await open("/makers/map");
    await act(() =>
      router.navigate({
        replace: true,
        search: { q: "ontario" },
        to: "/makers/map",
      }),
    );
    expect(searchPublic).toHaveBeenCalledOnce();
    expect(isMakerMapEnabled).toHaveBeenCalledOnce();
    expect(listPublicMakerPins).toHaveBeenCalledOnce();
    expect(listCatalogProductTypes).toHaveBeenCalledOnce();
  });

  it("searches again after a failed search", async () => {
    searchPublic.mockRejectedValueOnce(new Error("offline"));
    const router = await open("/makers/map?q=ontario");
    expect(container.textContent).toContain(
      "We couldn’t complete your search. Try again.",
    );
    for (const search of [{}, { q: "ontario" }])
      await act(() =>
        router.navigate({ replace: true, search, to: "/makers/map" }),
      );
    expect(searchPublic).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain("Try again.");
  });

  it("replaces an unsorted list and a partial view", async () => {
    const router = await open("/makers/map?types=slider,pen&lat=10&utm=x");
    expect(router.state.location.search).toEqual({ types: "pen,slider" });
    expect(router.history.length).toBe(1);
  });
});
