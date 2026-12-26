import Supercluster from "supercluster";
import {
  MAX_ZOOM,
  type MapSize,
  type MapTransform,
  project,
  scaleToZoom,
  unproject,
} from "./maker-map-projection";

/** Group makers closer than this many pixels. */
export const CLUSTER_RADIUS = 30;
/** Highest zoom that still groups; zoom 8 shows every maker as a pin. */
export const MAX_CLUSTER_ZOOM = 7;
/** Least distance between fanned-out pins at the same spot, in pixels. */
export const FAN_OUT_DISTANCE = 26;
/** Size of a marker's hit target, in pixels. */
export const MARKER_SIZE = 24;
/** Margin around the frame that still feeds grouping, so edge markers don't pop. */
const EDGE_PADDING = 40;

/** A located maker as the map shows it. */
export type MapMaker = {
  /** Maker id, matching directory search results. */
  id: number;
  /** Latitude, rounded to 2 decimals. */
  latitude: number;
  /** Longitude, rounded to 2 decimals. */
  longitude: number;
  /** Display name. */
  name: string;
  /** City and country, localized, for the tooltip and the pin's name. */
  place: string;
  /** Top-level product type slugs. */
  productTypes: readonly string[];
  /** Maker page slug. */
  slug: string;
};

/** Grouping index over the makers on the map. */
export type ClusterIndex = {
  /** Makers by slug. */
  makers: ReadonlyMap<string, MapMaker>;
  /** Supercluster index; each point's id is a maker slug. */
  supercluster: Supercluster<PointProperties>;
};

/** Properties stored on each supercluster point. */
type PointProperties = {
  /** Maker slug. */
  slug: string;
};

/** A screen position in pixels. */
export type ScreenPoint = {
  /** Distance from the frame's left edge. */
  x: number;
  /** Distance from the frame's top edge. */
  y: number;
};

/** Fields every marker has. */
type MarkerBase = ScreenPoint & {
  /** Where the maker or group really is; differs from x, y after fan-out. */
  anchor: ScreenPoint;
  /** Stable React key. */
  id: string;
};

/** One maker's pin. */
export type PinMarker = MarkerBase & {
  /** Marker kind. */
  kind: "pin";
  /** The maker. */
  maker: MapMaker;
};

/** A round count bubble for nearby makers. */
export type GroupMarker = MarkerBase & {
  /** Supercluster id, for members and expansion. */
  clusterId: number;
  /** Number of makers. */
  count: number;
  /** Zoom where the group splits, at most the maximum zoom. */
  expansionZoom: number;
  /** Marker kind. */
  kind: "group";
  /** The first three members, for the name and the focus after a zoom. */
  sample: readonly MapMaker[];
};

/** A pin or a group. */
export type MapMarker = PinMarker | GroupMarker;

/** A line from a fanned-out pin back to its true spot. */
export type LeaderLine = {
  /** The pin's id. */
  id: string;
  /** True spot. */
  from: ScreenPoint;
  /** Shown pin. */
  to: ScreenPoint;
};

/** Markers and leader lines for one transform. */
export type MarkerLayout = {
  /** Leader lines for fanned-out pins. */
  leaders: readonly LeaderLine[];
  /** Markers whose spot is in the frame, north to south then west to east. */
  markers: readonly MapMarker[];
  /** Grouping zoom used. */
  zoom: number;
};

/**
 * Builds the grouping index for a set of makers.
 *
 * @param makers - Located makers.
 * @returns The index.
 */
export function buildClusterIndex(makers: readonly MapMaker[]): ClusterIndex {
  const supercluster = new Supercluster<PointProperties>({
    // Radius in screen pixels: the world is 256 · 2^zoom pixels wide.
    extent: 256,
    maxZoom: MAX_CLUSTER_ZOOM,
    minZoom: 0,
    radius: CLUSTER_RADIUS,
  });
  supercluster.load(
    makers.map((maker) => ({
      geometry: {
        coordinates: [maker.longitude, maker.latitude],
        type: "Point" as const,
      },
      properties: { slug: maker.slug },
      type: "Feature" as const,
    })),
  );
  return {
    makers: new Map(makers.map((maker) => [maker.slug, maker])),
    supercluster,
  };
}

/**
 * Lists every maker in a group.
 *
 * @param index - Grouping index.
 * @param clusterId - Group's supercluster id.
 * @param limit - Most makers to return.
 * @returns The members, in index order.
 */
export function groupMembers(
  index: ClusterIndex,
  clusterId: number,
  limit = Number.POSITIVE_INFINITY,
): MapMaker[] {
  return index.supercluster
    .getLeaves(clusterId, limit)
    .flatMap(({ properties }) => {
      const maker = index.makers.get(properties.slug);
      return maker ? [maker] : [];
    });
}

/**
 * Gives the zoom the map groups at for a scale. The small nudge makes an
 * animated zoom that lands on 7.9999 split its groups like zoom 8.
 *
 * @param k - Transform scale.
 * @returns A whole zoom from 0 to the maximum.
 */
export function groupingZoom(k: number): number {
  return Math.min(MAX_ZOOM, Math.max(0, Math.floor(scaleToZoom(k) + 1e-6)));
}

/**
 * Lays out the markers for a transform: groups below zoom 8, pins at the
 * maximum zoom, same-spot pins fanned out, and only markers whose spot is in
 * the frame, each nudged so its whole hit target is inside.
 *
 * @param index - Grouping index.
 * @param transform - Current transform.
 * @param size - Frame size.
 * @returns Markers and leader lines.
 */
export function layoutMarkers(
  index: ClusterIndex,
  transform: MapTransform,
  size: MapSize,
): MarkerLayout {
  const { k, tx, ty } = transform;
  const zoom = groupingZoom(k);
  const northWest = unproject(
    (-EDGE_PADDING - tx) / k,
    (-EDGE_PADDING - ty) / k,
  );
  const southEast = unproject(
    (size.width + EDGE_PADDING - tx) / k,
    (size.height + EDGE_PADDING - ty) / k,
  );
  /**
   * Keeps a coordinate within ±limit, so the box stays on the world.
   *
   * @param value - Longitude or latitude.
   * @param limit - Largest magnitude allowed.
   * @returns The clamped value.
   */
  const clamp = (value: number, limit: number) =>
    Math.min(limit, Math.max(-limit, value));
  const features = index.supercluster.getClusters(
    [
      clamp(northWest.longitude, 180),
      clamp(southEast.latitude, 85),
      clamp(southEast.longitude, 180),
      clamp(northWest.latitude, 85),
    ],
    zoom,
  );

  /**
   * Converts a place to a position in the frame.
   *
   * @param longitude - Degrees east.
   * @param latitude - Degrees north.
   * @returns The screen position.
   */
  const toScreen = (longitude: number, latitude: number): ScreenPoint => {
    const world = project(longitude, latitude);
    return { x: world.x * k + tx, y: world.y * k + ty };
  };
  const markers: MapMarker[] = features.flatMap((feature): MapMarker[] => {
    const [longitude = 0, latitude = 0] = feature.geometry.coordinates;
    const anchor = toScreen(longitude, latitude);
    const { properties } = feature;
    if ("cluster" in properties && properties.cluster) {
      const clusterId = properties.cluster_id;
      return [
        {
          ...anchor,
          anchor,
          clusterId,
          count: properties.point_count,
          expansionZoom: Math.min(
            MAX_ZOOM,
            index.supercluster.getClusterExpansionZoom(clusterId),
          ),
          id: `group-${clusterId}`,
          kind: "group",
          sample: groupMembers(index, clusterId, 3),
        },
      ];
    }
    const maker = index.makers.get((properties as PointProperties).slug);
    return maker
      ? [{ ...anchor, anchor, id: maker.slug, kind: "pin", maker }]
      : [];
  });

  const spread = fanOutOverlaps(
    markers.filter(({ kind }) => kind === "pin"),
    FAN_OUT_DISTANCE,
  );
  const half = MARKER_SIZE / 2;
  /**
   * Moves a marker centre inward until its whole hit target fits.
   *
   * @param value - Centre on one axis.
   * @param max - Frame size on that axis.
   * @returns The adjusted centre.
   */
  const keepInside = (value: number, max: number) =>
    Math.min(max - half, Math.max(half, value));
  // A spot in the frame always shows, nudged at most half a target inward:
  // with the whole world in view, New Zealand sits closer to the edge than that.
  const shownMarkers = markers
    .map((marker) => ({ ...marker, ...spread.get(marker.id) }))
    .filter(
      ({ x, y }) => x >= 0 && y >= 0 && x <= size.width && y <= size.height,
    )
    .map((marker) => ({
      ...marker,
      x: keepInside(marker.x, size.width),
      y: keepInside(marker.y, size.height),
    }))
    .sort((a, b) => a.anchor.y - b.anchor.y || a.anchor.x - b.anchor.x);
  return {
    leaders: shownMarkers.flatMap(({ anchor, id, x, y }) =>
      spread.has(id) ? [{ from: anchor, id, to: { x, y } }] : [],
    ),
    markers: shownMarkers,
    zoom,
  };
}

/** A screen position with the marker id it belongs to. */
type IdentifiedPoint = ScreenPoint & {
  /** Marker id. */
  id: string;
};

/**
 * Reads where a point sits at one step of the fan-out.
 *
 * @param point - The point.
 * @returns Its position.
 */
type PointPosition = (point: IdentifiedPoint) => ScreenPoint;

/**
 * Spreads every connected set of points closer than a distance (A near B, B
 * near C) onto one ring around their centre, so neighbours on the ring sit at
 * least that far apart. A point a ring lands on joins that ring.
 *
 * @param points - Points with ids.
 * @param minDistance - Least distance between points, in pixels.
 * @returns New positions for the points that moved, by id.
 */
export function fanOutOverlaps(
  points: readonly IdentifiedPoint[],
  minDistance: number,
): Map<string, ScreenPoint> {
  const parent = points.map((_, i) => i);
  /**
   * Finds the set a point belongs to, by union-find.
   *
   * @param i - Point index.
   * @returns Index of the set's root point.
   */
  const root = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] ?? r;
    return r;
  };
  /**
   * Joins the sets of any two points closer than `minDistance`.
   *
   * @param at - Where a point sits now.
   * @returns Whether any sets joined.
   */
  const join = (at: PointPosition): boolean => {
    let joined = false;
    for (const [i, a] of points.entries())
      for (const [j, b] of points.entries()) {
        if (j <= i || root(i) === root(j)) continue;
        const p = at(a);
        const q = at(b);
        if (Math.hypot(p.x - q.x, p.y - q.y) < minDistance) {
          parent[root(j)] = root(i);
          joined = true;
        }
      }
    return joined;
  };
  /**
   * Puts each set of two or more points on a ring around its centre.
   *
   * @returns New positions for the points that moved, by id.
   */
  const rings = (): Map<string, ScreenPoint> => {
    const sets = new Map<number, IdentifiedPoint[]>();
    for (const [i, point] of points.entries())
      sets.set(root(i), [...(sets.get(root(i)) ?? []), point]);
    const moved = new Map<string, ScreenPoint>();
    for (const members of sets.values()) {
      if (members.length < 2) continue;
      const cx = members.reduce((sum, { x }) => sum + x, 0) / members.length;
      const cy = members.reduce((sum, { y }) => sum + y, 0) / members.length;
      // A chord of 2R·sin(π/n) between ring neighbours, kept above minDistance.
      const radius = Math.max(
        minDistance,
        (minDistance / 2 + 1) / Math.sin(Math.PI / members.length),
      );
      const ordered = [...members].sort(
        (a, b) =>
          Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx) ||
          a.id.localeCompare(b.id),
      );
      for (const [i, { id }] of ordered.entries()) {
        const angle = -Math.PI / 2 + (2 * Math.PI * i) / ordered.length;
        moved.set(id, {
          x: cx + radius * Math.cos(angle),
          y: cy + radius * Math.sin(angle),
        });
      }
    }
    return moved;
  };

  join((point) => point);
  let moved = rings();
  // A ring can land on a point outside its set: that point joins, and the ring is redrawn.
  while (join((point) => moved.get(point.id) ?? point)) moved = rings();
  return moved;
}
