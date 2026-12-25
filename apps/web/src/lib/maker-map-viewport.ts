import type { GeoPoint, MapTransform } from "./maker-map-projection";

/** The map's frame size and transform, as React reads it. */
export type ViewportSnapshot = MapTransform & {
  /** Frame height in pixels. */
  height: number;
  /** Whether gestures are attached and the transform is real. */
  ready: boolean;
  /** Frame width in pixels. */
  width: number;
};

/** Map moves that controls, keys and markers ask for. */
export type MapCommands = {
  /**
   * Fits places, capped at the maximum zoom.
   *
   * @param points - Places to fit.
   */
  fit: (points: readonly GeoPoint[]) => void;
  /**
   * Moves the map by screen pixels.
   *
   * @param dx - Horizontal move; positive moves the content right.
   * @param dy - Vertical move; positive moves the content down.
   */
  panBy: (dx: number, dy: number) => void;
  /** Fits every maker on the map. */
  showAll: () => void;
  /** Zooms in one step around the centre. */
  zoomIn: () => void;
  /** Zooms out one step around the centre. */
  zoomOut: () => void;
  /**
   * Zooms to where a group splits, centred on its members.
   *
   * @param points - The group's members.
   * @param zoom - The group's expansion zoom.
   */
  zoomToGroup: (points: readonly GeoPoint[], zoom: number) => void;
};

/** Snapshot before gestures attach, and on the server. */
const notReady: ViewportSnapshot = {
  height: 0,
  k: 1,
  ready: false,
  tx: 0,
  ty: 0,
  width: 0,
};

/** Ignores a command while gestures are detached. */
const ignore = () => {};

/** Commands that do nothing while gestures are detached. */
const idleCommands: MapCommands = {
  fit: ignore,
  panBy: ignore,
  showAll: ignore,
  zoomIn: ignore,
  zoomOut: ignore,
  zoomToGroup: ignore,
};

/** An external store for the map's transform, with the gesture commands. */
export type ViewportSource = ReturnType<typeof createViewportSource>;

/**
 * Creates the store `useSyncExternalStore` reads the map transform from.
 * Gestures write it at most once a frame and register the commands.
 *
 * @returns The viewport source.
 */
export function createViewportSource() {
  let snapshot = notReady;
  let registered = idleCommands;
  const listeners = new Set<() => void>();
  return {
    /** Commands that forward to the attached gestures. */
    commands: {
      /**
       * Fits places through the attached gestures.
       *
       * @param points - Places to fit.
       */
      fit: (points) => {
        registered.fit(points);
      },
      /**
       * Pans through the attached gestures.
       *
       * @param dx - Horizontal move in pixels.
       * @param dy - Vertical move in pixels.
       */
      panBy: (dx, dy) => {
        registered.panBy(dx, dy);
      },
      /** Fits every maker through the attached gestures. */
      showAll: () => {
        registered.showAll();
      },
      /** Zooms in through the attached gestures. */
      zoomIn: () => {
        registered.zoomIn();
      },
      /** Zooms out through the attached gestures. */
      zoomOut: () => {
        registered.zoomOut();
      },
      /**
       * Zooms to a group through the attached gestures.
       *
       * @param points - The group's members.
       * @param zoom - The group's expansion zoom.
       */
      zoomToGroup: (points, zoom) => {
        registered.zoomToGroup(points, zoom);
      },
    } satisfies MapCommands,
    /**
     * Reads the current snapshot.
     *
     * @returns The snapshot.
     */
    getSnapshot: () => snapshot,
    /**
     * Reads the server snapshot: not ready, so the server renders empty sea.
     *
     * @returns The snapshot.
     */
    getServerSnapshot: () => notReady,
    /**
     * Registers the attached gestures' commands.
     *
     * @param commands - Commands, or `null` when gestures detach.
     */
    register: (commands: MapCommands | null) => {
      registered = commands ?? idleCommands;
    },
    /**
     * Replaces the snapshot and notifies subscribers.
     *
     * @param next - New snapshot.
     */
    set: (next: ViewportSnapshot) => {
      snapshot = next;
      for (const listener of listeners) listener();
    },
    /**
     * Subscribes to snapshot changes.
     *
     * @param listener - Change callback.
     * @returns Unsubscribe.
     */
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
