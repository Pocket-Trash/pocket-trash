import { z } from "zod";
import type { MakerAddress } from "./maker-location.js";

/** What a geocoded pin stands for: the street, the postal code, or the city. */
export type GeocodePrecision = "street" | "postal" | "city";

/** One looked-up place. */
export type GeocodeResult = {
  /** Place name in the requested language, as OpenStreetMap labels it. */
  displayName: string;
  /** Latitude in degrees. */
  latitude: number;
  /** Longitude in degrees. */
  longitude: number;
  /** The most specific address part the match used. */
  precision: GeocodePrecision;
};

/**
 * Looks up a maker address.
 *
 * @param address - Address with a country and a city or postal code.
 * @param locale - Language for the returned place name, such as `en-US`.
 * @returns The first match inside the address's country, or `null` when no rung matches.
 * @rejects With `web.admin.makers.locationUnavailable` when the service fails, throttles, times out or answers malformed data.
 */
export type Geocode = (
  address: MakerAddress & {
    /** ISO 3166-1 alpha-2 country code. */
    countryCode: string;
  },
  locale: string,
) => Promise<GeocodeResult | null>;

/** Error message, and localization key, for a failed lookup service. */
export const geocoderUnavailable = "web.admin.makers.locationUnavailable";

/** Nominatim search endpoint (OSMF public server). */
const nominatimSearchUrl = "https://nominatim.openstreetmap.org/search";
/** Gap between requests; the usage policy allows 1 a second for the whole app. */
const requestGapMs = 1100;
/** Cap for one whole lookup, every rung included. */
const lookupTimeoutMs = 10_000;

/** A coordinate that Nominatim sends as a string or a number. */
const coordinateSchema = z.coerce.number().finite();

/** The fields used from a Nominatim `jsonv2` search answer. */
const searchResponseSchema = z.array(
  z.object({
    address: z.object({ country_code: z.string() }),
    display_name: z.string(),
    lat: coordinateSchema.min(-90).max(90),
    lon: coordinateSchema.min(-180).max(180),
  }),
);

/**
 * Creates a Nominatim geocoder that tries the full address, then without the
 * street, then postal code and country, then city and country, and keeps
 * requests at least 1.1 s apart.
 *
 * shortcut: the pacing covers one server instance only; add a shared limiter if saves ever run in parallel across instances.
 *
 * @param options - Request identity and transport.
 * @param options.userAgent - User-Agent that names the app, as the usage policy requires.
 * @param options.fetch - Fetch implementation; tests pass a fake.
 * @returns A geocoder for admin address saves.
 * @rejects When the returned geocoder cannot reach Nominatim, gets an error status or malformed answer, or times out.
 */
export function createNominatimGeocoder({
  fetch = globalThis.fetch,
  userAgent,
}: {
  /** Fetch implementation; tests pass a fake. */
  fetch?: typeof globalThis.fetch;
  /** User-Agent that names the app. */
  userAgent: string;
}): Geocode {
  let queue: Promise<void> = Promise.resolve();
  let nextRequestAt = 0;

  /**
   * Waits for this request's turn in the shared queue.
   *
   * @param signal - Abort signal of the whole lookup.
   * @returns Completion when the request may start.
   * @rejects When the lookup times out while waiting.
   */
  function takeTurn(signal: AbortSignal): Promise<void> {
    const turn = queue.then(async () => {
      const wait = nextRequestAt - Date.now();
      if (wait > 0) await delay(wait, signal);
      nextRequestAt = Date.now() + requestGapMs;
    });
    queue = turn.catch(() => {});
    return turn;
  }

  return async (address, locale) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), lookupTimeoutMs);
    const sent = new Set<string>();
    try {
      for (const rung of addressRungs(address)) {
        const params = new URLSearchParams({
          addressdetails: "1",
          countrycodes: address.countryCode.toLowerCase(),
          format: "jsonv2",
          limit: "1",
          ...rung.fields,
        });
        const key = params.toString();
        if (sent.has(key)) continue;
        sent.add(key);
        await takeTurn(controller.signal);
        const response = await fetch(`${nominatimSearchUrl}?${key}`, {
          headers: { "Accept-Language": locale, "User-Agent": userAgent },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(geocoderUnavailable);
        const [hit] = searchResponseSchema.parse(await response.json());
        if (hit?.address.country_code.toUpperCase() === address.countryCode)
          return {
            displayName: hit.display_name,
            latitude: hit.lat,
            longitude: hit.lon,
            precision: rung.precision,
          };
      }
      return null;
    } catch {
      // Network errors carry the request URL, which holds the address.
      throw new Error(geocoderUnavailable);
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * Lists the lookup ladder for an address, most specific first, skipping rungs
 * that lack their fields.
 *
 * @param address - Address with a country.
 * @returns Structured query fields and the precision of a match on each rung.
 */
function addressRungs(address: MakerAddress) {
  /**
   * Builds structured query fields, leaving out empty values.
   *
   * @param fields - Candidate Nominatim fields.
   * @returns Fields with a value.
   */
  const present = (fields: Record<string, string | null>) =>
    Object.fromEntries(
      Object.entries(fields).filter(
        (entry): entry is [string, string] => entry[1] !== null,
      ),
    );
  const withoutStreet = {
    city: address.city,
    postalcode: address.postalCode,
    state: address.region,
  };
  const areaPrecision: GeocodePrecision = address.postalCode
    ? "postal"
    : "city";
  return [
    {
      fields: present({ ...withoutStreet, street: address.street }),
      precision: address.street ? "street" : areaPrecision,
    },
    { fields: present(withoutStreet), precision: areaPrecision },
    ...(address.postalCode
      ? [
          {
            fields: { postalcode: address.postalCode },
            precision: "postal" as const,
          },
        ]
      : []),
    ...(address.city
      ? [{ fields: { city: address.city }, precision: "city" as const }]
      : []),
  ] satisfies {
    /** Nominatim structured query fields for this rung. */
    fields: Record<string, string>;
    /** Precision a hit on this rung has. */
    precision: GeocodePrecision;
  }[];
}

/**
 * Resolves after a delay, or rejects when the signal aborts first.
 *
 * @param ms - Delay in milliseconds.
 * @param signal - Abort signal.
 * @returns Completion after the delay.
 * @rejects When the signal aborts.
 */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error(geocoderUnavailable));
      },
      { once: true },
    );
  });
}
