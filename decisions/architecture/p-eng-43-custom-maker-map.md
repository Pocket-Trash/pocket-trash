# Build the maker map on our own SVG outline

Status: Accepted

Sources:

- [Maker map project and plan](https://linear.app/pocket-trash/project/maker-map-3f8796961a9f)
- [Maker map page behind the maker-map flag](https://linear.app/pocket-trash/issue/ENG-818/maker-map-page-behind-the-maker-map-flag)

## Decision

`/makers/map` draws makers on a world outline we build and commit, with no map
library and no tiles. Leaflet, MapLibre and Highcharts maps were ruled out.

- `apps/web/scripts/build-world-map.ts` (`pnpm --filter @app/web map:build`)
  turns Natural Earth land, borders and the 15 largest lakes into
  `apps/web/src/maps/world.svg`: one Web Mercator SVG with three symbols,
  Antarctica dropped. The build packages (`d3-geo`, `topojson-*`,
  `world-atlas`) are dev dependencies only.
- The browser projects coordinates with the Web Mercator formula in
  `maker-map-projection.ts`; it ships no projection library.
- `d3-zoom` with `d3-selection` and `d3-transition` handles pan, zoom, pinch
  and click-after-drag. `supercluster` groups nearby makers. Same-spot makers
  fan out at the deepest zoom with leader lines. These four runtime packages
  add about 22 KB gzip.
- Pins and groups are React elements over the SVG, so they are real links and
  buttons with names, focus and keyboard support.
- Coordinates come from our database, rounded to 2 decimals in the pins API.

## Consequences

- The map needs no API keys, tile servers or third-party requests, and follows
  the app theme through CSS tokens.
- Detail stops at the outline's resolution: zoom 8 shows coastlines and lakes,
  not streets. Some pins near coasts land in water.
- Changing the outline means rerunning the build script and committing the
  new `world.svg`.
- We own gesture, grouping and focus behaviour, so its tests (unit, stories
  with real `d3-zoom`, local E2E) stay with the map code.
