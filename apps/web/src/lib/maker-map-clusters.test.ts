import { describe, expect, it } from "vitest";
import { mapMakerFixtures } from "@/components/maker-map-fixtures";
import {
  buildClusterIndex,
  FAN_OUT_DISTANCE,
  fanOutOverlaps,
  groupMembers,
  layoutMarkers,
  MARKER_SIZE,
  type MarkerLayout,
  type ScreenPoint,
} from "./maker-map-clusters";
import {
  fitBounds,
  MAX_ZOOM,
  NORTH_Y,
  project,
  viewToTransform,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  zoomToScale,
} from "./maker-map-projection";

/**
 * Lays out the whole world at a zoom, in a frame big enough to hold it.
 *
 * @param zoom - Web-map zoom.
 * @returns The marker layout.
 */
function wholeWorld(zoom: number) {
  const k = zoomToScale(zoom);
  const size = {
    height: WORLD_HEIGHT * k + 100,
    width: WORLD_WIDTH * k + 100,
  };
  return layoutMarkers(
    buildClusterIndex(mapMakerFixtures),
    { k, tx: 50, ty: 50 - NORTH_Y * k },
    size,
  );
}

/**
 * Lists each maker the layout shows, once per pin and once per group member.
 *
 * @param layout - Marker layout.
 * @returns Maker slugs, sorted.
 */
function shownSlugs(layout: MarkerLayout) {
  const index = buildClusterIndex(mapMakerFixtures);
  return layout.markers
    .flatMap((marker) =>
      marker.kind === "pin"
        ? [marker.maker.slug]
        : groupMembers(index, marker.clusterId).map(({ slug }) => slug),
    )
    .sort();
}

/**
 * Measures the distance between two points.
 *
 * @param a - First point.
 * @param b - Second point.
 * @returns The distance.
 */
function distance(a: ScreenPoint, b: ScreenPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

describe("layoutMarkers", () => {
  const all = mapMakerFixtures.map(({ slug }) => slug).sort();

  for (let zoom = 0; zoom <= MAX_ZOOM; zoom++)
    it(`shows every maker exactly once at zoom ${zoom}`, () => {
      expect(shownSlugs(wholeWorld(zoom))).toEqual(all);
    });

  it("groups shared cities below zoom 8 and pins every maker at zoom 8", () => {
    expect(
      wholeWorld(3).markers.filter(({ kind }) => kind === "group").length,
    ).toBeGreaterThan(0);
    expect(
      wholeWorld(MAX_ZOOM).markers.every(({ kind }) => kind === "pin"),
    ).toBe(true);
  });

  it("splits a group at its expansion zoom", () => {
    const index = buildClusterIndex(mapMakerFixtures);
    for (const group of wholeWorld(2).markers) {
      if (group.kind !== "group") continue;
      const members = groupMembers(index, group.clusterId);
      const centre = {
        latitude:
          members.reduce((sum, { latitude }) => sum + latitude, 0) /
          members.length,
        longitude:
          members.reduce((sum, { longitude }) => sum + longitude, 0) /
          members.length,
        zoom: group.expansionZoom,
      };
      const size = { height: 2000, width: 2000 };
      const layout = layoutMarkers(index, viewToTransform(centre, size), size);
      const holders = layout.markers.filter((marker) =>
        marker.kind === "pin"
          ? members.some(({ slug }) => slug === marker.maker.slug)
          : groupMembers(index, marker.clusterId).some(({ slug }) =>
              members.some((member) => member.slug === slug),
            ),
      );
      expect(holders.length).toBeGreaterThan(1);
    }
  });

  it("orders markers north to south, then west to east", () => {
    const { markers } = wholeWorld(4);
    const keys = markers.map(({ anchor }) => [anchor.y, anchor.x]);
    expect(keys).toEqual(
      [...keys].sort(
        (a, b) => (a[0] ?? 0) - (b[0] ?? 0) || (a[1] ?? 0) - (b[1] ?? 0),
      ),
    );
  });

  it("leaves out markers whose spot is outside the frame", () => {
    const index = buildClusterIndex(mapMakerFixtures);
    const vancouver = project(-123.11, 49.26);
    const k = zoomToScale(MAX_ZOOM);
    const size = { height: 400, width: 400 };
    const layout = layoutMarkers(
      index,
      { k, tx: -5 - vancouver.x * k, ty: 200 - vancouver.y * k },
      size,
    );
    expect(layout.markers.some(({ id }) => id === "autmog")).toBe(false);
  });

  it("nudges a marker at the edge so its whole hit target is inside", () => {
    const index = buildClusterIndex(mapMakerFixtures);
    const vancouver = project(-123.11, 49.26);
    const k = zoomToScale(MAX_ZOOM);
    const size = { height: 400, width: 400 };
    const layout = layoutMarkers(
      index,
      { k, tx: 5 - vancouver.x * k, ty: 200 - vancouver.y * k },
      size,
    );
    const autmog = layout.markers.find(({ id }) => id === "autmog");
    expect(autmog?.x).toBe(MARKER_SIZE / 2);
    expect(autmog?.anchor.x).toBeCloseTo(5, 6);
  });

  it("shows New Zealand when the whole world fills a phone", () => {
    const index = buildClusterIndex(mapMakerFixtures);
    const size = { height: 506, width: 390 };
    const layout = layoutMarkers(
      index,
      fitBounds(mapMakerFixtures, size),
      size,
    );
    expect(
      layout.markers.some((marker) =>
        marker.kind === "pin"
          ? marker.id === "magnus"
          : groupMembers(index, marker.clusterId).some(
              ({ slug }) => slug === "magnus",
            ),
      ),
    ).toBe(true);
  });

  it("fans out the two San Francisco makers at zoom 8", () => {
    const sf = mapMakerFixtures.filter(({ place }) =>
      place.startsWith("San Francisco"),
    );
    const size = { height: 600, width: 600 };
    const layout = layoutMarkers(
      buildClusterIndex(sf),
      viewToTransform({ latitude: 37.79, longitude: -122.41, zoom: 8 }, size),
      size,
    );
    const [a, b] = layout.markers;
    expect(layout.markers).toHaveLength(2);
    if (!a || !b) throw new Error("Expected two pins.");
    expect(distance(a, b)).toBeGreaterThanOrEqual(FAN_OUT_DISTANCE);
    expect(layout.leaders).toHaveLength(2);
  });
});

describe("fanOutOverlaps", () => {
  it("spreads identical points at least 26 px apart", () => {
    const spread = fanOutOverlaps(
      ["a", "b", "c", "d"].map((id) => ({ id, x: 100, y: 100 })),
      FAN_OUT_DISTANCE,
    );
    const points = [...spread.values()];
    for (const [i, p] of points.entries())
      for (const q of points.slice(i + 1))
        expect(distance(p, q)).toBeGreaterThanOrEqual(FAN_OUT_DISTANCE);
  });

  it("puts a chain A-B-C on one ring", () => {
    const spread = fanOutOverlaps(
      [
        { id: "a", x: 100, y: 100 },
        { id: "b", x: 120, y: 100 },
        { id: "c", x: 140, y: 100 },
      ],
      FAN_OUT_DISTANCE,
    );
    const points = [...spread.values()];
    expect(points).toHaveLength(3);
    for (const [i, p] of points.entries())
      for (const q of points.slice(i + 1))
        expect(distance(p, q)).toBeGreaterThanOrEqual(FAN_OUT_DISTANCE);
  });

  it("keeps a fanned point clear of a neighbour outside its set", () => {
    const input = [
      { id: "a", x: 100, y: 100 },
      { id: "b", x: 100, y: 100 },
      // Far enough from a and b to stay out of their set, but on their ring.
      { id: "c", x: 100, y: 100 - FAN_OUT_DISTANCE - 4 },
    ];
    const spread = fanOutOverlaps(input, FAN_OUT_DISTANCE);
    const points = input.map((point) => spread.get(point.id) ?? point);
    for (const [i, p] of points.entries())
      for (const q of points.slice(i + 1))
        expect(distance(p, q)).toBeGreaterThanOrEqual(FAN_OUT_DISTANCE);
  });

  it("leaves points that are already far apart", () => {
    expect(
      fanOutOverlaps(
        [
          { id: "a", x: 0, y: 0 },
          { id: "b", x: 100, y: 0 },
        ],
        FAN_OUT_DISTANCE,
      ).size,
    ).toBe(0);
  });
});
