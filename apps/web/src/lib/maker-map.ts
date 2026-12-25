import { normalizeCatalogSearch } from "./catalog-search";
import { parseDirectorySearch } from "./directory-search";
import type { MapMaker } from "./maker-map-clusters";
import { MAX_ZOOM, type MapView } from "./maker-map-projection";
import { SEARCH_QUERY_MIN_LENGTH } from "./search-constants";

/** The maker map's URL search. */
export type MakerMapSearch = {
  /** View centre latitude, 3 decimals. */
  lat?: number;
  /** View centre longitude, 3 decimals. */
  lng?: number;
  /** Maker search text. */
  q?: string;
  /** Selected top-level product type slugs, sorted and comma-separated. */
  types?: string;
  /** View zoom, 1 decimal. */
  z?: number;
};

/**
 * Reads a URL number, which the router may hand over as text.
 *
 * @param value - The raw value.
 * @returns The finite number, or `null`.
 */
function readNumber(value: unknown): number | null {
  const number =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value)
        : Number.NaN;
  return Number.isFinite(number) ? number : null;
}

/**
 * Rounds to a number of decimals.
 *
 * @param value - The number.
 * @param decimals - Decimal places.
 * @returns The rounded number.
 */
function round(value: number, decimals: number): number {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

/**
 * Parses the maker map's URL search. Type slugs are sorted and de-duplicated,
 * and a view keeps `lat`, `lng` and `z` only together.
 *
 * @param value - Raw route search.
 * @returns The canonical search.
 */
export function parseMakerMapSearch(
  value: Record<string, unknown>,
): MakerMapSearch {
  const { q } = parseDirectorySearch({
    q: typeof value.q === "number" ? String(value.q) : value.q,
  });
  const types =
    typeof value.types === "string"
      ? [...new Set(value.types.split(","))]
          .filter((slug) => /^[a-z0-9-]+$/u.test(slug))
          .sort()
          .join(",")
      : "";
  const lat = readNumber(value.lat);
  const lng = readNumber(value.lng);
  const z = readNumber(value.z);
  return {
    ...(q ? { q } : {}),
    ...(types ? { types } : {}),
    ...(lat !== null && lng !== null && z !== null
      ? { lat: round(lat, 3), lng: round(lng, 3), z: round(z, 1) }
      : {}),
  };
}

/**
 * Checks whether a URL search is already canonical, so the route replaces
 * any other form, including unknown keys and partial views.
 *
 * @param raw - The URL search as the router parsed it.
 * @returns Whether `parseMakerMapSearch` would keep it unchanged.
 */
export function isCanonicalMakerMapSearch(raw: Record<string, unknown>) {
  const parsed: Record<string, unknown> = parseMakerMapSearch(raw);
  const keys = Object.keys(raw);
  return (
    keys.length === Object.keys(parsed).length &&
    keys.every((key) => raw[key] === parsed[key])
  );
}

/** A view as the URL stores it. */
export type MakerMapSearchView = Required<
  Pick<MakerMapSearch, "lat" | "lng" | "z">
>;

/**
 * Reads the URL's view, clamped to the map: 84°N to 58°S and zoom 0 to 8.
 *
 * @param search - The canonical search.
 * @returns The view, or `null` when the URL has none.
 */
export function mapSearchView(search: MakerMapSearch): MapView | null {
  if (search.lat === undefined || search.lng === undefined) return null;
  if (search.z === undefined) return null;
  /**
   * Keeps a number inside a range.
   *
   * @param value - The number.
   * @param min - Lowest value.
   * @param max - Highest value.
   * @returns The clamped number.
   */
  const clamp = (value: number, min: number, max: number) =>
    Math.min(max, Math.max(min, value));
  return {
    latitude: clamp(search.lat, -58, 84),
    longitude: clamp(search.lng, -180, 180),
    zoom: clamp(search.z, 0, MAX_ZOOM),
  };
}

/**
 * Rounds a settled view for the URL: about 100 m and a tenth of a zoom step.
 *
 * @param view - The view.
 * @returns The URL view.
 */
export function roundView(view: MapView): MakerMapSearchView {
  return {
    lat: round(view.latitude, 3),
    lng: round(view.longitude, 3),
    z: round(view.zoom, 1),
  };
}

/** What narrows the makers on the map. */
export type MapFilters = {
  /** Search text, as loaded. */
  query: string;
  /** Maker ids the directory search ranked for the query. */
  rankedIds: readonly number[];
  /** Selected top-level type slugs; none means every type. */
  types: readonly string[];
};

/**
 * Narrows the makers by search, then by type. A search matches the
 * directory's ranked makers and any maker whose city, region or country
 * contains it.
 *
 * @param makers - Located makers.
 * @param filters - Search and types.
 * @returns `matches`, the search alone (the map fits these), and `shown`.
 */
export function filterMapMakers(
  makers: readonly MapMaker[],
  { query, rankedIds, types }: MapFilters,
): {
  /** Makers matching the search, ignoring types. */
  matches: readonly MapMaker[];
  /** Makers matching the search and the types. */
  shown: readonly MapMaker[];
} {
  const text = normalizeCatalogSearch(query);
  const ranked = new Set(rankedIds);
  const matches =
    text.length < SEARCH_QUERY_MIN_LENGTH
      ? makers
      : makers.filter(
          ({ id, place }) =>
            ranked.has(id) || normalizeCatalogSearch(place).includes(text),
        );
  const shown = types.length
    ? matches.filter(({ productTypes }) =>
        productTypes.some((type) => types.includes(type)),
      )
    : matches;
  return { matches, shown };
}
