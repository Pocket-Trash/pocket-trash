import { select } from "d3-selection";
import "d3-transition";
import {
  type D3ZoomEvent,
  type ZoomTransform,
  zoom,
  zoomIdentity,
} from "d3-zoom";
import {
  constrainTransform,
  fitBounds,
  type GeoPoint,
  MAX_ZOOM,
  type MapSize,
  type MapTransform,
  type MapView,
  minScale,
  NORTH_Y,
  project,
  transformToView,
  viewToTransform,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  zoomToScale,
} from "./maker-map-projection";
import type { MapCommands, ViewportSource } from "./maker-map-viewport";

/** Pixels an arrow key pans. */
export const PAN_STEP = 80;
/** Movement that turns a press into a drag, matching d3's click distance. */
const DRAG_DISTANCE = 4;
/** Length of an animated zoom, unless the user prefers reduced motion. */
const ZOOM_DURATION = 250;

/** What the map gestures need from the component. */
export type MapGestureOptions = {
  /** Places the first view and "show all" fit: the search's matches, or every maker. */
  allPoints: readonly GeoPoint[];
  /** View to open at, or `null` to fit every maker. */
  initialView: MapView | null;
  /** Called when Esc is pressed on a control or marker. */
  onEscape: () => void;
  /** Called when a user gesture stops. */
  onGestureEnd: () => void;
  /** Called once a drag moves more than 4 px, or a wheel or pinch zooms. */
  onGestureStart: () => void;
  /**
   * Called when a user gesture or command comes to rest; never on mount or
   * resize.
   *
   * @param view - The view at rest.
   */
  onViewSettled?: (view: MapView) => void;
  /** Whether to fit `allPoints` once attached to a shown map, because they changed. */
  refit?: boolean;
  /** Store the transform is written to. */
  viewport: ViewportSource;
};

/**
 * Converts a plain transform to d3's.
 *
 * @param transform - Plain transform.
 * @returns The d3 transform.
 */
function toZoomTransform({ k, tx, ty }: MapTransform): ZoomTransform {
  return zoomIdentity.translate(tx, ty).scale(k);
}

/**
 * Says whether the user asked for reduced motion.
 *
 * @returns Whether zooms should jump.
 */
function prefersReducedMotion(): boolean {
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Attaches pan and zoom to a map region: d3-zoom on its `.maker-map-surface`,
 * arrow and zoom keys on its controls and markers, a resize observer that
 * keeps the centre and zoom, and the commands on the viewport source. The
 * first view comes from `initialView` or fits every maker; a re-attach
 * restores the current view. Neither writes a settled view.
 *
 * @param region - Map region holding the controls and the surface.
 * @param options - Store, makers and callbacks.
 * @returns Cleanup that detaches everything.
 */
export function mountMapGestures(
  region: HTMLElement,
  options: MapGestureOptions,
): () => void {
  const surface = region.querySelector<HTMLElement>(".maker-map-surface");
  if (!surface) return () => {};
  const { viewport } = options;
  const selection = select<HTMLElement, unknown>(surface);
  let size: MapSize = { height: 0, width: 0 };
  let frame = 0;
  let pending: ZoomTransform | null = null;
  let commanded = false;
  let started = false;
  let moving = false;
  let gestureFrom: ZoomTransform = zoomIdentity;

  /**
   * Publishes a transform to the viewport store.
   *
   * @param transform - The d3 transform.
   */
  const write = (transform: ZoomTransform) => {
    viewport.set({
      ...size,
      k: transform.k,
      ready: true,
      tx: transform.x,
      ty: transform.y,
    });
  };
  const behaviour = zoom<HTMLElement, unknown>()
    .clickDistance(4)
    .on("start", (event: D3ZoomEvent<HTMLElement, unknown>) => {
      gestureFrom = event.transform;
    })
    .on("zoom", (event: D3ZoomEvent<HTMLElement, unknown>) => {
      const { transform } = event;
      // d3 starts a gesture on every press, so a tap must not count as a pan.
      if (
        event.sourceEvent &&
        !moving &&
        (transform.k !== gestureFrom.k ||
          Math.hypot(transform.x - gestureFrom.x, transform.y - gestureFrom.y) >
            DRAG_DISTANCE)
      ) {
        moving = true;
        options.onGestureStart();
      }
      pending = transform;
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        if (pending) write(pending);
      });
    })
    .on("end", (event: D3ZoomEvent<HTMLElement, unknown>) => {
      if (moving) {
        moving = false;
        options.onGestureEnd();
      }
      const settled = Boolean(event.sourceEvent) || commanded;
      commanded = false;
      if (settled && options.onViewSettled)
        options.onViewSettled(
          transformToView(
            {
              k: event.transform.k,
              tx: event.transform.x,
              ty: event.transform.y,
            },
            size,
          ),
        );
    });

  /** Sets the zoom limits and pan bounds for the current frame size. */
  const configure = () => {
    behaviour
      .extent([
        [0, 0],
        [size.width, size.height],
      ])
      .scaleExtent([minScale(size.width), zoomToScale(MAX_ZOOM)])
      .translateExtent([
        [0, NORTH_Y],
        [WORLD_WIDTH, NORTH_Y + WORLD_HEIGHT],
      ]);
  };
  /**
   * Sets a transform at once, with no animation and no settle report.
   *
   * @param transform - Target transform.
   */
  const jump = (transform: MapTransform) => {
    const k = Math.max(minScale(size.width), transform.k);
    const next = toZoomTransform(constrainTransform({ ...transform, k }, size));
    behaviour.transform(selection, next);
    cancelAnimationFrame(frame);
    frame = 0;
    write(next);
  };
  /**
   * Animates to a transform, unless the user prefers reduced motion.
   *
   * @param transform - Target transform.
   */
  const move = (transform: MapTransform) => {
    commanded = true;
    const target = toZoomTransform(constrainTransform(transform, size));
    if (prefersReducedMotion()) behaviour.transform(selection, target);
    else
      behaviour.transform(
        selection.transition().duration(ZOOM_DURATION),
        target,
      );
  };
  /**
   * Zooms around the centre, animated unless the user prefers reduced motion.
   *
   * @param factor - Scale multiplier.
   */
  const scaleBy = (factor: number) => {
    commanded = true;
    if (prefersReducedMotion()) behaviour.scaleBy(selection, factor);
    else
      behaviour.scaleBy(selection.transition().duration(ZOOM_DURATION), factor);
  };

  const commands: MapCommands = {
    /**
     * Fits places.
     *
     * @param points - Places to fit.
     */
    fit: (points) => {
      move(fitBounds(points, size));
    },
    /**
     * Pans by screen pixels.
     *
     * @param dx - Horizontal move.
     * @param dy - Vertical move.
     */
    panBy: (dx, dy) => {
      commanded = true;
      const { k } = viewport.getSnapshot();
      behaviour.translateBy(selection, dx / k, dy / k);
    },
    /** Fits every maker. */
    showAll: () => {
      move(fitBounds(options.allPoints, size));
    },
    /** Doubles the scale. */
    zoomIn: () => {
      scaleBy(2);
    },
    /** Halves the scale. */
    zoomOut: () => {
      scaleBy(0.5);
    },
    /**
     * Zooms to where a group splits, centred on its members.
     *
     * @param points - The group's members.
     * @param zoomLevel - The group's expansion zoom.
     */
    zoomToGroup: (points, zoomLevel) => {
      const projected = points.map(({ longitude, latitude }) =>
        project(longitude, latitude),
      );
      const xs = projected.map(({ x }) => x);
      const ys = projected.map(({ y }) => y);
      const k = zoomToScale(zoomLevel);
      move({
        k,
        tx: size.width / 2 - ((Math.min(...xs) + Math.max(...xs)) / 2) * k,
        ty: size.height / 2 - ((Math.min(...ys) + Math.max(...ys)) / 2) * k,
      });
    },
  };

  /** Attaches d3-zoom and shows the first view once the frame has a size. */
  const start = () => {
    const current = viewport.getSnapshot();
    const view = current.ready
      ? transformToView(current, current)
      : options.initialView;
    configure();
    selection.call(behaviour).on("dblclick.zoom", null);
    jump(
      view ? viewToTransform(view, size) : fitBounds(options.allPoints, size),
    );
    viewport.register(commands);
    started = true;
    if (current.ready && options.refit) commands.fit(options.allPoints);
  };
  const observer = new ResizeObserver(() => {
    const before = { ...size };
    size = { height: surface.clientHeight, width: surface.clientWidth };
    if (!size.width || !size.height) return;
    if (!started) return start();
    const snapshot = viewport.getSnapshot();
    configure();
    jump(viewToTransform(transformToView(snapshot, before), size));
  });
  observer.observe(surface);

  /**
   * Builds a key action that pans by one step.
   *
   * @param dx - Horizontal step.
   * @param dy - Vertical step.
   * @returns The action.
   */
  const pan = (dx: number, dy: number) => () => {
    commands.panBy(dx, dy);
  };
  const keys: Record<string, () => void> = {
    "+": commands.zoomIn,
    "-": commands.zoomOut,
    "0": commands.showAll,
    "=": commands.zoomIn,
    ArrowDown: pan(0, -PAN_STEP),
    ArrowLeft: pan(PAN_STEP, 0),
    ArrowRight: pan(-PAN_STEP, 0),
    ArrowUp: pan(0, PAN_STEP),
    Escape: options.onEscape,
  };
  /**
   * Runs the map key action when focus is on the map, a control or a marker.
   *
   * @param event - The key event.
   */
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (
      !(event.target instanceof Element) ||
      (event.target !== region &&
        !event.target.closest(".maker-map-control, .maker-map-marker"))
    )
      return;
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };
  /**
   * Stops pinch and Ctrl+wheel from zooming the page. At a zoom limit d3 lets
   * the wheel through; a trackpad pinch must still never zoom the page.
   *
   * @param event - Wheel or Safari gesture event.
   */
  const blockPageZoom = (event: Event) => {
    if (!(event instanceof WheelEvent) || event.ctrlKey) event.preventDefault();
  };
  region.addEventListener("keydown", onKeyDown);
  region.addEventListener("wheel", blockPageZoom, { passive: false });
  region.addEventListener("gesturestart", blockPageZoom);

  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    selection.interrupt();
    selection.on(".zoom", null);
    region.removeEventListener("keydown", onKeyDown);
    region.removeEventListener("wheel", blockPageZoom);
    region.removeEventListener("gesturestart", blockPageZoom);
    viewport.register(null);
  };
}
