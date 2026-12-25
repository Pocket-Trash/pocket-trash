import { describe, expect, it } from "vitest";
import {
  constrainTransform,
  fitBounds,
  MAX_ZOOM,
  minScale,
  NORTH_Y,
  project,
  scaleToZoom,
  transformToView,
  unproject,
  viewToTransform,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  zoomToScale,
} from "./maker-map-projection";

/** Vancouver, BC. */
const vancouver = { latitude: 49.26, longitude: -123.11 };
/** Auckland, New Zealand. */
const auckland = { latitude: -36.85, longitude: 174.76 };

describe("project", () => {
  it("puts known points where Web Mercator does", () => {
    expect(project(0, 0)).toEqual({ x: 512, y: 512 });
    expect(project(-180, 0).x).toBe(0);
    expect(project(180, 0).x).toBe(WORLD_WIDTH);
    expect(project(0, 84).y).toBeCloseTo(NORTH_Y, 0);
    expect(project(0, -58).y).toBeCloseTo(NORTH_Y + WORLD_HEIGHT, 0);
  });

  it("round trips through unproject", () => {
    for (const { latitude, longitude } of [vancouver, auckland]) {
      const { x, y } = project(longitude, latitude);
      const back = unproject(x, y);
      expect(back.longitude).toBeCloseTo(longitude, 9);
      expect(back.latitude).toBeCloseTo(latitude, 9);
    }
  });
});

describe("zoom", () => {
  it("makes the world 256 * 2^z pixels wide", () => {
    expect(zoomToScale(2)).toBe(1);
    expect(WORLD_WIDTH * zoomToScale(0)).toBe(256);
    expect(WORLD_WIDTH * zoomToScale(MAX_ZOOM)).toBe(65_536);
    expect(scaleToZoom(zoomToScale(5.3))).toBeCloseTo(5.3, 9);
  });
});

describe("view and transform", () => {
  for (const size of [
    { height: 506, width: 390 },
    { height: 600, width: 1024 },
    { height: 900, width: 1440 },
  ])
    it(`round trip at ${size.width}x${size.height}`, () => {
      const view = { latitude: 43.26, longitude: -79.87, zoom: 6.4 };
      const back = transformToView(viewToTransform(view, size), size);
      expect(back.latitude).toBeCloseTo(view.latitude, 9);
      expect(back.longitude).toBeCloseTo(view.longitude, 9);
      expect(back.zoom).toBeCloseTo(view.zoom, 9);
    });
});

describe("constrainTransform", () => {
  it("keeps the world filling the width", () => {
    const size = { height: 506, width: 390 };
    const k = minScale(size.width);
    expect(constrainTransform({ k, tx: 50, ty: 0 }, size).tx).toBeCloseTo(0, 9);
    expect(constrainTransform({ k, tx: -50, ty: 0 }, size).tx).toBeCloseTo(
      0,
      9,
    );
  });

  it("centres a world shorter than the frame, with sea above and below", () => {
    const size = { height: 506, width: 390 };
    const k = minScale(size.width);
    const { ty } = constrainTransform({ k, tx: 0, ty: 0 }, size);
    const top = NORTH_Y * k + ty;
    const bottom = size.height - ((NORTH_Y + WORLD_HEIGHT) * k + ty);
    expect(top).toBeGreaterThan(0);
    expect(top).toBeCloseTo(bottom, 9);
  });
});

describe("fitBounds", () => {
  it("shows Vancouver to Auckland on a phone", () => {
    const size = { height: 506, width: 390 };
    const transform = fitBounds([vancouver, auckland], size);
    for (const { latitude, longitude } of [vancouver, auckland]) {
      const { x, y } = project(longitude, latitude);
      const sx = x * transform.k + transform.tx;
      const sy = y * transform.k + transform.ty;
      expect(sx).toBeGreaterThanOrEqual(0);
      expect(sx).toBeLessThanOrEqual(size.width);
      expect(sy).toBeGreaterThanOrEqual(0);
      expect(sy).toBeLessThanOrEqual(size.height);
    }
    expect(transform.k).toBe(minScale(size.width));
  });

  it("caps one maker at the maximum zoom, centred", () => {
    const size = { height: 600, width: 800 };
    const transform = fitBounds([vancouver], size);
    expect(transform.k).toBe(zoomToScale(MAX_ZOOM));
    const view = transformToView(transform, size);
    expect(view.longitude).toBeCloseTo(vancouver.longitude, 6);
    expect(view.latitude).toBeCloseTo(vancouver.latitude, 6);
  });

  it("leaves 48 px around a spread of makers", () => {
    const size = { height: 600, width: 800 };
    const points = [
      { latitude: 43.26, longitude: -79.87 },
      { latitude: 45.5, longitude: -73.57 },
    ];
    const transform = fitBounds(points, size);
    const xs = points.map(
      ({ longitude, latitude }) =>
        project(longitude, latitude).x * transform.k + transform.tx,
    );
    expect(Math.min(...xs)).toBeCloseTo(48, 6);
    expect(Math.max(...xs)).toBeCloseTo(752, 6);
  });
});
