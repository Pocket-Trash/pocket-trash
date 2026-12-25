import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";
import { createNominatimGeocoder, geocoderUnavailable } from "./geocoding.js";

/** A full Canadian address with a unit number in the street. */
const address = {
  city: "Toronto",
  countryCode: "CA",
  postalCode: "M5V 3L9",
  region: "Ontario",
  street: "100 - 290 Bremner Blvd",
};

/**
 * Builds a Nominatim `jsonv2` answer with one hit.
 *
 * @param overrides - Fields to change on the hit.
 * @returns A JSON response.
 */
function hit(overrides: Record<string, unknown> = {}) {
  return Response.json([
    {
      address: { country_code: "ca" },
      display_name: "Toronto, Ontario, Canada",
      lat: "43.6426",
      lon: "-79.3871",
      ...overrides,
    },
  ]);
}

/**
 * Lists every query sent, as URL search parameters.
 *
 * @param fetch - Fake fetch.
 * @returns Search parameters of each request, in order.
 */
function sentQueries(fetch: Mock<typeof globalThis.fetch>) {
  return fetch.mock.calls.map(([url]) => new URL(String(url)).searchParams);
}

/**
 * Runs one lookup while advancing fake time past the request gaps.
 *
 * @param fetch - Fake fetch.
 * @param input - Address to look up.
 * @returns The lookup result, or the error it rejected with.
 */
async function lookUp(
  fetch: Mock<typeof globalThis.fetch>,
  input: Parameters<ReturnType<typeof createNominatimGeocoder>>[0] = address,
) {
  const geocode = createNominatimGeocoder({
    fetch,
    userAgent: "PocketTrash/test (+https://pocket-trash.app)",
  });
  const pending = geocode(input, "es-MX").catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(5000);
  return await pending;
}

describe("createNominatimGeocoder", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns a street match from the full address", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => hit());
    await expect(lookUp(fetch)).resolves.toEqual({
      displayName: "Toronto, Ontario, Canada",
      latitude: 43.6426,
      longitude: -79.3871,
      precision: "street",
    });
    const [query] = sentQueries(fetch);
    expect(Object.fromEntries(query ?? [])).toEqual({
      addressdetails: "1",
      city: "Toronto",
      countrycodes: "ca",
      format: "jsonv2",
      limit: "1",
      postalcode: "M5V 3L9",
      state: "Ontario",
      street: "100 - 290 Bremner Blvd",
    });
  });

  it("sends the User-Agent and the admin's language", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => hit());
    await lookUp(fetch);
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({
      headers: {
        "Accept-Language": "es-MX",
        "User-Agent": "PocketTrash/test (+https://pocket-trash.app)",
      },
    });
  });

  it("drops the street when the full address finds nothing", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(hit({ lat: 43.64, lon: -79.39 }));
    await expect(lookUp(fetch)).resolves.toMatchObject({
      latitude: 43.64,
      precision: "postal",
    });
    expect(sentQueries(fetch)[1]?.has("street")).toBe(false);
  });

  it("keeps requests at least 1.1 s apart", async () => {
    const times: number[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      times.push(Date.now());
      return Response.json([]);
    });
    await expect(lookUp(fetch)).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(4);
    for (const [index, time] of times.entries())
      if (index)
        expect(time - (times[index - 1] ?? 0)).toBeGreaterThanOrEqual(1100);
  });

  it("sends one request for a postal code and country", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json([]));
    await expect(
      lookUp(fetch, {
        city: null,
        countryCode: "GB",
        postalCode: "SW1A 1AA",
        region: null,
        street: null,
      }),
    ).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects a match from another country", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      hit({ address: { country_code: "us" } }),
    );
    await expect(lookUp(fetch)).resolves.toBeNull();
  });

  it.each([
    ["HTTP 429", () => new Response("slow down", { status: 429 })],
    ["HTTP 503", () => new Response("down", { status: 503 })],
    ["a malformed body", () => Response.json({ error: "nope" })],
    ["out-of-range coordinates", () => hit({ lat: "91" })],
  ])("reports the service unavailable on %s", async (_, answer) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => answer());
    const error = await lookUp(fetch);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(geocoderUnavailable);
  });

  it("fails on a network error after an empty first rung, without the URL", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json([]))
      .mockRejectedValueOnce(
        new TypeError(
          "fetch failed: https://nominatim.openstreetmap.org/search?street=100",
        ),
      );
    const error = await lookUp(fetch);
    expect((error as Error).message).toBe(geocoderUnavailable);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("times out after 10 s", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      (_, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const geocode = createNominatimGeocoder({
      fetch,
      userAgent: "PocketTrash/test",
    });
    const pending = geocode(address, "en-US").catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(((await pending) as Error).message).toBe(geocoderUnavailable);
  });
});
