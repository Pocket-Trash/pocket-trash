/**
 * Web Mercator maths for the maker map, shared by the page and the outline
 * build script. World units: the world is 1024 wide, cropped to 84°N–58°S.
 *
 * @packageDocumentation
 */

/** World width in world units. */
export const WORLD_WIDTH = 1024;
/** World y of the map's north edge, 84°N. */
export const NORTH_Y = 31.4;
/** World height from 84°N to 58°S. */
export const WORLD_HEIGHT = 684.1;
/** Highest zoom; every maker is a pin here. */
export const MAX_ZOOM = 8;
/** Space left around fitted makers, in pixels. */
export const FIT_PADDING = 48;

/** World units per radian of longitude. */
const radius = WORLD_WIDTH / (2 * Math.PI);

/** A point in world units. */
export type WorldPoint = {
  /** Distance from the antimeridian, west to east. */
  x: number;
  /** Distance from the top of the uncropped square world. */
  y: number;
};

/** A place in degrees. */
export type GeoPoint = {
  /** Latitude in degrees. */
  latitude: number;
  /** Longitude in degrees. */
  longitude: number;
};

/** A map centre and web-map zoom. */
export type MapView = GeoPoint & {
  /** Web-map zoom: the world is 256 · 2^zoom pixels wide. */
  zoom: number;
};

/** A d3-zoom style transform: screen = world · k + (tx, ty). */
export type MapTransform = {
  /** Scale. */
  k: number;
  /** Horizontal offset in pixels. */
  tx: number;
  /** Vertical offset in pixels. */
  ty: number;
};

/** A map frame size in pixels. */
export type MapSize = {
  /** Frame height. */
  height: number;
  /** Frame width. */
  width: number;
};

/**
 * Projects a place to world units.
 *
 * @param longitude - Longitude in degrees.
 * @param latitude - Latitude in degrees.
 * @returns The world point.
 */
export function project(longitude: number, latitude: number): WorldPoint {
  const phi = (latitude * Math.PI) / 180;
  return {
    x: (WORLD_WIDTH * (longitude + 180)) / 360,
    y: WORLD_WIDTH / 2 - radius * Math.log(Math.tan(Math.PI / 4 + phi / 2)),
  };
}

/**
 * Converts world units back to a place.
 *
 * @param x - World x.
 * @param y - World y.
 * @returns The place in degrees.
 */
export function unproject(x: number, y: number): GeoPoint {
  return {
    latitude:
      (360 / Math.PI) * Math.atan(Math.exp((WORLD_WIDTH / 2 - y) / radius)) -
      90,
    longitude: (360 * x) / WORLD_WIDTH - 180,
  };
}

/**
 * Converts a web-map zoom to a transform scale.
 *
 * @param zoom - Web-map zoom.
 * @returns The scale.
 */
export function zoomToScale(zoom: number): number {
  return 2 ** (zoom - 2);
}

/**
 * Converts a transform scale to a web-map zoom.
 *
 * @param k - Scale.
 * @returns The zoom.
 */
export function scaleToZoom(k: number): number {
  return Math.log2(k) + 2;
}

/**
 * Gives the smallest scale, where the world exactly fills the frame's width.
 *
 * @param width - Frame width.
 * @returns The scale.
 */
export function minScale(width: number): number {
  return width / WORLD_WIDTH;
}

/**
 * Converts a view to the transform that centres it in a frame.
 *
 * @param view - Centre and zoom.
 * @param size - Frame size.
 * @returns The transform.
 */
export function viewToTransform(view: MapView, size: MapSize): MapTransform {
  const k = zoomToScale(view.zoom);
  const { x, y } = project(view.longitude, view.latitude);
  return { k, tx: size.width / 2 - x * k, ty: size.height / 2 - y * k };
}

/**
 * Converts a transform to the view at the frame's centre.
 *
 * @param transform - Current transform.
 * @param size - Frame size.
 * @returns The view.
 */
export function transformToView(
  transform: MapTransform,
  size: MapSize,
): MapView {
  const { k, tx, ty } = transform;
  return {
    ...unproject((size.width / 2 - tx) / k, (size.height / 2 - ty) / k),
    zoom: scaleToZoom(k),
  };
}

/**
 * Keeps the world box covering the frame, as d3-zoom's default constrain does
 * with the world box as its translate extent: a world shorter than the frame
 * is centred, with sea above and below.
 *
 * @param transform - Transform to constrain.
 * @param size - Frame size.
 * @returns The constrained transform.
 */
export function constrainTransform(
  transform: MapTransform,
  size: MapSize,
): MapTransform {
  const { k, tx, ty } = transform;
  const dx0 = -tx / k;
  const dx1 = (size.width - tx) / k - WORLD_WIDTH;
  const dy0 = -ty / k - NORTH_Y;
  const dy1 = (size.height - ty) / k - (NORTH_Y + WORLD_HEIGHT);
  const shiftX =
    dx1 > dx0 ? (dx0 + dx1) / 2 : Math.min(0, dx0) || Math.max(0, dx1);
  const shiftY =
    dy1 > dy0 ? (dy0 + dy1) / 2 : Math.min(0, dy0) || Math.max(0, dy1);
  return { k, tx: tx + k * shiftX, ty: ty + k * shiftY };
}

/**
 * Fits places in a frame with padding, between the whole-width scale and a
 * maximum zoom. One place, or none, gets the maximum zoom or the whole world.
 *
 * @param points - Places to show.
 * @param size - Frame size.
 * @param padding - Space around the places, in pixels.
 * @param maxZoom - Highest zoom to use.
 * @returns The constrained transform.
 */
export function fitBounds(
  points: readonly GeoPoint[],
  size: MapSize,
  padding = FIT_PADDING,
  maxZoom = MAX_ZOOM,
): MapTransform {
  const projected = points.map(({ longitude, latitude }) =>
    project(longitude, latitude),
  );
  const xs = projected.length ? projected.map(({ x }) => x) : [0, WORLD_WIDTH];
  const ys = projected.length
    ? projected.map(({ y }) => y)
    : [NORTH_Y, NORTH_Y + WORLD_HEIGHT];
  const [minX, maxX] = [Math.min(...xs), Math.max(...xs)];
  const [minY, maxY] = [Math.min(...ys), Math.max(...ys)];
  const fit = Math.min(
    (size.width - 2 * padding) / (maxX - minX),
    (size.height - 2 * padding) / (maxY - minY),
  );
  const k = Math.min(Math.max(fit, minScale(size.width)), zoomToScale(maxZoom));
  return constrainTransform(
    {
      k,
      tx: size.width / 2 - ((minX + maxX) / 2) * k,
      ty: size.height / 2 - ((minY + maxY) / 2) * k,
    },
    size,
  );
}
