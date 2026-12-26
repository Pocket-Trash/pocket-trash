import type {
  CatalogProductTypeSummary,
  PublicMakerPin,
} from "@package/services";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { AppShell } from "@/components/app-shell";
import {
  DirectorySearch,
  DirectorySearchStatus,
} from "@/components/directory-search";
import { MakerMap, type MapProductType } from "@/components/maker-map";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { catalogProductTypeLabel, useCatalogCopy } from "@/lib/catalog-copy";
import {
  type DirectorySearchState,
  rankedDirectoryIds,
} from "@/lib/directory-search";
import { formatMakerAddress } from "@/lib/maker-location";
import {
  filterMapMakers,
  type MakerMapSearch,
  mapSearchView,
} from "@/lib/maker-map";
import type { MapMaker } from "@/lib/maker-map-clusters";
import { useMakerMapView } from "@/lib/use-maker-map-view";
import { useLocale } from "@/providers/locale-provider";

/** Id of the maker list, the skip link's target. */
const LIST_ID = "maker-map-list";

/** What the maker map page shows. */
export type MakerMapPageProps = {
  /** Directory search results for `search.q`. */
  directorySearch: DirectorySearchState;
  /**
   * Replaces some keys of the URL search; an undefined key is removed.
   *
   * @param changes - The keys to replace.
   */
  onSearchChange(changes: MakerMapSearch): void;
  /** Located makers. */
  pins: readonly PublicMakerPin[];
  /** Product types, for the chips and the card's type names. */
  productTypes: readonly CatalogProductTypeSummary[];
  /**
   * The query in the search box: the router's latest, which runs ahead of
   * `search.q` while its results load.
   */
  query: string;
  /** The URL search: query, types and view. */
  search: MakerMapSearch;
};

/**
 * Shows located makers on a world map with type chips and a search, a
 * status line, and the maker list as the text alternative. The view, search
 * and types live in the URL.
 *
 * @param props - Pins, product types, search results and the URL search.
 * @param props.directorySearch - Directory search results for `search.q`.
 * @param props.onSearchChange - Replaces some keys of the URL search.
 * @param props.pins - Located makers.
 * @param props.productTypes - Product types, for the chips and type names.
 * @param props.query - The query in the search box.
 * @param props.search - The URL search, whose results are shown.
 * @returns The maker map page.
 */
export function MakerMapPage({
  directorySearch,
  onSearchChange,
  pins,
  productTypes,
  query,
  search,
}: MakerMapPageProps) {
  const t = useCatalogCopy();
  const { locale } = useLocale();
  const { flush, onViewSettled } = useMakerMapView(search, onSearchChange);
  const makers = useMemo<MapMaker[]>(
    () =>
      pins.map((pin) => ({
        id: pin.id,
        latitude: pin.latitude,
        longitude: pin.longitude,
        name: pin.name,
        place: formatMakerAddress(pin, locale),
        productTypes: pin.productTypes,
        slug: pin.slug,
      })),
    [locale, pins],
  );
  const shownQuery = search.q ?? "";
  const types = search.types?.split(",") ?? [];
  const { matches, shown } = useMemo(
    () =>
      filterMapMakers(makers, {
        query: shownQuery,
        rankedIds: rankedDirectoryIds(
          directorySearch.items,
          new Set(["maker"]),
        ),
        types: search.types?.split(",") ?? [],
      }),
    [directorySearch.items, makers, shownQuery, search.types],
  );
  const typeNames: MapProductType[] = productTypes
    .filter(({ isPartOrAccessory }) => !isPartOrAccessory)
    .map(({ name, slug }) => ({
      name: catalogProductTypeLabel(t, slug, name),
      slug,
    }));
  const typeList = useMemo(
    () => new Intl.ListFormat(locale, { style: "short", type: "unit" }),
    [locale],
  );
  return (
    // Before any link leaves, the URL takes the unsaved view, so Back returns to it.
    // biome-ignore lint/a11y/noStaticElementInteractions: it only listens for link clicks.
    <div
      className="contents"
      onClickCapture={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('a[href]:not([href^="#"])')
        )
          flush();
      }}
    >
      <AppShell
        breadcrumbItems={[{ label: t("web.navigation.makers"), to: "/makers" }]}
        title={t("web.makers.map.title")}
      >
        <main className="mx-auto grid w-full max-w-7xl gap-4 p-4 md:p-6">
          <header className="grid gap-2">
            <h1 className="m-0 text-3xl font-semibold">
              {t("web.makers.map.title")}
            </h1>
            <p className="m-0 text-muted-foreground">
              {t("web.makers.map.description")}
            </p>
            <DirectorySearch
              onQueryChange={(next) => flush({ q: next || undefined })}
              placeholderKey="web.search.directory.makersPlaceholder"
              query={query}
            />
            <DirectorySearchStatus
              query={query}
              status={query === shownQuery ? directorySearch.status : "loading"}
            />
            {typeNames.length ? (
              <ToggleGroup
                aria-label={t("web.makers.map.typesLabel")}
                className="flex-wrap"
                onValueChange={(next) =>
                  flush({ types: next.join(",") || undefined })
                }
                type="multiple"
                value={types}
              >
                {typeNames.map(({ name, slug }) => (
                  <ToggleGroupItem key={slug} value={slug}>
                    {name}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            ) : null}
            <p className="m-0 text-sm" role="status">
              {!makers.length
                ? t("web.makers.map.noneYet")
                : !matches.length
                  ? t("web.makers.map.emptySearch", { query: shownQuery })
                  : !shown.length
                    ? t("web.makers.map.emptyFilters")
                    : t("web.makers.map.shown", { count: shown.length })}
            </p>
            {makers.length && !matches.length ? (
              <Link
                className="w-fit underline underline-offset-4"
                search={{ q: shownQuery }}
                to="/makers"
              >
                {t("web.makers.map.searchAll")}
              </Link>
            ) : null}
            <a
              className="sr-only focus:not-sr-only focus:w-fit focus:underline"
              href={`#${LIST_ID}`}
            >
              {t("web.makers.map.skipToList")}
            </a>
          </header>
          <MakerMap
            home={matches.length ? matches : makers}
            initialView={mapSearchView(search)}
            makers={shown}
            onViewSettled={onViewSettled}
            productTypes={typeNames}
          />
          <section aria-labelledby={`${LIST_ID}-title`} className="grid gap-2">
            <h2 className="m-0 text-xl font-semibold" id={`${LIST_ID}-title`}>
              {t("web.makers.map.list")}
            </h2>
            <ul
              className="m-0 grid list-none gap-1 p-0 sm:grid-cols-2 lg:grid-cols-3"
              id={LIST_ID}
            >
              {shown.map(({ name, place, productTypes: makerTypes, slug }) => {
                // The map card's types line, here for screen readers too.
                const typeLine = typeList.format(
                  typeNames
                    .filter(({ slug: type }) => makerTypes.includes(type))
                    .map(({ name: type }) => type),
                );
                return (
                  <li key={slug}>
                    <Link
                      className="underline-offset-4 hover:underline"
                      params={{ slug }}
                      to="/makers/$slug"
                    >
                      {name}
                    </Link>
                    <span className="text-muted-foreground">
                      {" "}
                      · {place}
                      {typeLine ? ` · ${typeLine}` : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        </main>
      </AppShell>
    </div>
  );
}
