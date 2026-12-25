import { describe, expect, it } from "vitest";
import {
  filterMapMakers,
  isCanonicalMakerMapSearch,
  mapSearchView,
  parseMakerMapSearch,
  roundView,
} from "./maker-map";
import type { MapMaker } from "./maker-map-clusters";

describe("parseMakerMapSearch", () => {
  it("sorts and de-duplicates type slugs and rounds the view", () => {
    expect(
      parseMakerMapSearch({
        lat: 43.65432,
        lng: -79.38,
        q: "  lathe ",
        types: "slider,pen,slider,Not A Slug,",
        z: 5.26,
      }),
    ).toEqual({
      lat: 43.654,
      lng: -79.38,
      q: "lathe",
      types: "pen,slider",
      z: 5.3,
    });
  });

  it("drops a view that is missing a part", () => {
    expect(parseMakerMapSearch({ lat: 43.65, lng: -79.38 })).toEqual({});
    expect(parseMakerMapSearch({ lat: 43.65, lng: "west", z: 3 })).toEqual({});
  });

  it("reads a number search as text", () => {
    expect(parseMakerMapSearch({ q: 1911 })).toEqual({ q: "1911" });
  });
});

describe("isCanonicalMakerMapSearch", () => {
  it.each([
    [{}],
    [{ lat: 43.65, lng: -79.38, q: "1911", types: "pen,slider", z: 8 }],
    // Out-of-range views are clamped in memory, not rewritten.
    [{ lat: 89, lng: 0, z: 12 }],
  ])("keeps %j", (search) => {
    expect(isCanonicalMakerMapSearch(search)).toBe(true);
  });

  it.each([
    [{ types: "slider,pen" }],
    [{ q: 1911 }],
    [{ lat: 43.65, lng: -79.38 }],
    [{ lat: 43.65432, lng: -79.38, z: 8 }],
    [{ utm_source: "mail" }],
  ])("replaces %j", (search) => {
    expect(isCanonicalMakerMapSearch(search)).toBe(false);
  });
});

describe("map views in the URL", () => {
  it("clamps a URL view to the map", () => {
    expect(mapSearchView({ lat: 89, lng: 200, z: 12 })).toEqual({
      latitude: 84,
      longitude: 180,
      zoom: 8,
    });
    expect(mapSearchView({ lat: -70, lng: -181, z: -1 })).toEqual({
      latitude: -58,
      longitude: -180,
      zoom: 0,
    });
  });

  it("has no view without one in the URL", () => {
    expect(mapSearchView({ q: "lathe" })).toBeNull();
  });

  it("rounds a settled view for the URL", () => {
    expect(
      roundView({ latitude: 43.65432, longitude: -79.3811, zoom: 5.26 }),
    ).toEqual({ lat: 43.654, lng: -79.381, z: 5.3 });
  });
});

describe("filterMapMakers", () => {
  /**
   * Builds a located maker.
   *
   * @param id - Maker id.
   * @param place - City, region and country.
   * @param productTypes - Top-level type slugs.
   * @returns The maker.
   */
  const maker = (
    id: number,
    place: string,
    productTypes: string[],
  ): MapMaker => ({
    id,
    latitude: 0,
    longitude: 0,
    name: `Maker ${id}`,
    place,
    productTypes,
    slug: `maker-${id}`,
  });
  const hamilton = maker(1, "Hamilton, Ontario, Canada", ["pen"]);
  const kelowna = maker(2, "Kelowna, British Columbia, Canada", ["slider"]);
  const auckland = maker(3, "Auckland, New Zealand", []);
  const montreal = maker(4, "Montréal, Québec, Canada", ["pen", "slider"]);
  const makers = [hamilton, kelowna, auckland, montreal];

  it("shows every maker without a search or types", () => {
    expect(
      filterMapMakers(makers, { query: "", rankedIds: [], types: [] }),
    ).toEqual({ matches: makers, shown: makers });
  });

  it("ignores a one-letter search, as the directory does", () => {
    expect(
      filterMapMakers(makers, { query: "a", rankedIds: [], types: [] }).matches,
    ).toEqual(makers);
  });

  it("matches the directory's ranked makers and places", () => {
    expect(
      filterMapMakers(makers, { query: "lathe", rankedIds: [3], types: [] })
        .matches,
    ).toEqual([auckland]);
    expect(
      filterMapMakers(makers, { query: "QUEBEC", rankedIds: [], types: [] })
        .matches,
    ).toEqual([montreal]);
    expect(
      filterMapMakers(makers, { query: "ontario", rankedIds: [], types: [] })
        .matches,
    ).toEqual([hamilton]);
  });

  it("shows search matches with any selected type", () => {
    expect(
      filterMapMakers(makers, {
        query: "canada",
        rankedIds: [],
        types: ["slider"],
      }),
    ).toEqual({
      matches: [hamilton, kelowna, montreal],
      shown: [kelowna, montreal],
    });
  });
});
