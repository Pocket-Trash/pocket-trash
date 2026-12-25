/**
 * Builds the maker map's world outline, `src/maps/world.svg`, from
 * Natural Earth 4.1.0 (public domain): countries from `world-atlas` and the 15
 * largest lakes, filtered once into `scripts/data/lakes-50m.json`.
 *
 * Run with `pnpm --filter @app/web map:build`.
 *
 * @packageDocumentation
 */
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { geoContains, geoMercator, geoPath } from "d3-geo";
import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import { feature, merge, mesh } from "topojson-client";
import { topology } from "topojson-server";
import { presimplify, quantile, simplify } from "topojson-simplify";
import type {
  GeometryCollection,
  Objects,
  Topology,
} from "topojson-specification";
import { mapMakerFixtures } from "../src/components/maker-map-fixtures.ts";
import {
  NORTH_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from "../src/lib/maker-map-projection.ts";

/** Share of points kept, by weight: 0.15 keeps the top 15%. */
const KEEP = 0.15;
/** Natural Earth's id for Antarctica, which the cropped map never shows. */
const ANTARCTICA = "010";

/**
 * Simplifies a topology, keeping the top share of points by weight.
 *
 * @template T - Topology type.
 * @param input - Topology to simplify.
 * @returns The simplified topology.
 */
function simplified<T extends Topology>(input: T): T {
  const weighted = presimplify(input as Topology<Objects<object>>);
  return simplify(weighted, quantile(weighted, KEEP)) as unknown as T;
}

/** Objects in the world-atlas countries file. */
type CountryObjects = {
  /** Country shapes keyed by ISO numeric id. */
  countries: GeometryCollection;
};

/**
 * Builds the outline and writes the SVG.
 *
 * @rejects When an input cannot be read or the output cannot be written.
 */
async function main() {
  const require = createRequire(import.meta.url);
  const countries = JSON.parse(
    await readFile(require.resolve("world-atlas/countries-50m.json"), "utf8"),
  ) as Topology<CountryObjects>;
  countries.objects.countries.geometries =
    countries.objects.countries.geometries.filter(
      ({ id }) => id !== ANTARCTICA,
    );
  const world = simplified(countries);
  const land = merge(world, world.objects.countries.geometries as never);
  const borders = mesh(world, world.objects.countries, (a, b) => a !== b);

  const lakesInput = JSON.parse(
    await readFile(
      fileURLToPath(new URL("data/lakes-50m.json", import.meta.url)),
      "utf8",
    ),
  ) as FeatureCollection<Polygon | MultiPolygon>;
  const lakesTopology = simplified(topology({ lakes: lakesInput }));
  const lakesObject = lakesTopology.objects.lakes;
  if (!lakesObject) throw new Error("The lakes topology has no lakes.");
  const lakes = feature(lakesTopology, lakesObject);

  const projection = geoMercator()
    .scale(WORLD_WIDTH / (2 * Math.PI))
    .translate([WORLD_WIDTH / 2, WORLD_WIDTH / 2]);
  const path = geoPath(projection).digits(2);
  const viewBox = `0 ${NORTH_Y} ${WORLD_WIDTH} ${WORLD_HEIGHT}`;
  /**
   * Wraps one path in a symbol that shares the world's viewBox.
   *
   * @param id - Symbol id.
   * @param d - Path data, or null when empty.
   * @returns The symbol markup.
   */
  const symbol = (id: string, d: string | null) =>
    `<symbol id="${id}" viewBox="${viewBox}"><path vector-effect="non-scaling-stroke" d="${d ?? ""}"/></symbol>`;
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg">',
    "<!-- Maker map outline. Natural Earth 4.1.0 (public domain): world-atlas@2.0.2 countries-50m without Antarctica, and the 15 largest ne_50m_lakes. topojson-simplify keeps the top 15% of points; Web Mercator, 1024 wide, cropped to 84°N-58°S. Built by apps/web/scripts/build-world-map.ts; colours come from the page. -->",
    symbol("world-land", path(land)),
    symbol("world-lakes", path(lakes)),
    symbol("world-borders", path(borders)),
    "</svg>",
    "",
  ].join("\n");
  const output = fileURLToPath(
    new URL("../src/maps/world.svg", import.meta.url),
  );
  await writeFile(output, svg);
  process.stdout.write(
    `Wrote ${output} (${Math.round(svg.length / 1024)} KB).\n`,
  );

  const wet = mapMakerFixtures.filter(
    ({ latitude, longitude }) =>
      !geoContains(land, [longitude, latitude]) ||
      geoContains(lakes, [longitude, latitude]),
  );
  process.stdout.write(
    `${wet.length} of ${mapMakerFixtures.length} fixture pins fall in water${
      wet.length ? `: ${wet.map(({ name }) => name).join(", ")}` : ""
    }.\n`,
  );
}

await main();
