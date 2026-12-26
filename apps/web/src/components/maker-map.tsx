import {
  faHouse,
  faMinus,
  faPlus,
} from "@awesome.me/kit-64c2f1f813/icons/classic/light";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Link } from "@tanstack/react-router";
import type React from "react";
import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  type EffectEntity,
  type EffectReducer,
  useEffectReducer,
} from "use-effect-reducer";
import { Button } from "@/components/ui/button";
import { useCatalogCopy } from "@/lib/catalog-copy";
import {
  buildClusterIndex,
  type ClusterIndex,
  type GroupMarker,
  groupMembers,
  layoutMarkers,
  type MapMaker,
  type MapMarker,
  type PinMarker,
} from "@/lib/maker-map-clusters";
import { mountMapGestures } from "@/lib/maker-map-gestures";
import {
  type GeoPoint,
  type MapView,
  NORTH_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from "@/lib/maker-map-projection";
import {
  createViewportSource,
  type MapCommands,
} from "@/lib/maker-map-viewport";
import worldUrl from "@/maps/world.svg?url";
import { useLocale } from "@/providers/locale-provider";

/** A top-level product type, in the order the page lists them. */
export type MapProductType = {
  /** Localized name. */
  name: string;
  /** Product type slug. */
  slug: string;
};

/** What the maker map shows. */
export type MakerMapProps = {
  /**
   * Places the first view and "show all" fit: the search's matches, or every
   * maker. The map fits them again when they change.
   */
  home: readonly GeoPoint[];
  /** View to open at; omitted, the map fits `home`. */
  initialView?: MapView | null;
  /** Located makers. */
  makers: readonly MapMaker[];
  /**
   * Called when a user gesture or command comes to rest.
   *
   * @param view - The view at rest.
   */
  onViewSettled?: (view: MapView) => void;
  /** Product types in display order, for the card's types line. */
  productTypes: readonly MapProductType[];
};

/** Delay before a card hides, so the pointer can reach it (WCAG 1.4.13). */
const CARD_HIDE_DELAY = 200;
/** Markers closer than this to the top edge show their card below. */
const CARD_FLIP_Y = 96;
/** Half the card's 16rem max width: closer to a side edge, the card lines up with the marker. */
const CARD_HALF_WIDTH = 128;
/** World symbols, drawn in this order. */
const WORLD_LAYERS = ["world-land", "world-lakes", "world-borders"] as const;

/** Hover, touch arming and focus for the map's markers. */
type MapUi = {
  /** Slug of the pin a first tap armed. */
  armed: string | null;
  /** Whether Esc closed the card until the next hover or focus. */
  dismissed: boolean;
  /** Whether a drag, wheel or pinch is moving the map. */
  dragging: boolean;
  /** Slug of the maker whose marker has focus; a group stands for its first member. */
  focused: string | null;
  /** Pending card hide. */
  hide?: EffectEntity<MapUi, MapUiEvent>;
  /** Id of the marker under a mouse or pen. */
  hovered: string | null;
};

/** Things that happen to the markers and the card. */
type MapUiEvent =
  | {
      /** A first tap armed a pin. */
      type: "armed";
      /** The pin's maker slug. */
      slug: string;
    }
  | {
      /** Esc closed the card. */
      type: "dismissed";
    }
  | {
      /** A drag, wheel or pinch started moving the map. */
      type: "dragged";
    }
  | {
      /** The map stopped moving. */
      type: "dropped";
    }
  | {
      /** Focus moved to a marker, or away from the markers. */
      type: "focused";
      /** The marker's maker slug, or `null`. */
      slug: string | null;
    }
  | {
      /** The card's hide delay ran out. */
      type: "hidden";
    }
  | {
      /** A mouse or pen entered a marker or its card. */
      type: "hovered";
      /** The marker's id. */
      id: string;
    }
  | {
      /** A mouse or pen left a marker or its card. */
      type: "left";
    }
  | {
      /** A press landed on the map, not on a marker. */
      type: "mapPressed";
    }
  | {
      /** A marker left the view, so the pointer is no longer on it. */
      type: "unmounted";
      /** The marker's id. */
      id: string;
    };

/** The card's delayed hide. */
type MapUiEffect = {
  /** Effect implementation. */
  type: "hideLater";
};

/** Starting UI state. */
const initialUi: MapUi = {
  armed: null,
  dismissed: false,
  dragging: false,
  focused: null,
  hovered: null,
};

/**
 * Applies marker events; only `left` schedules work, the card's hide. Only
 * events about what the pointer is on replace a pending hide.
 *
 * @param state - Current UI state.
 * @param event - What happened.
 * @param exec - Effect queue.
 * @returns The next UI state.
 */
const uiReducer: EffectReducer<MapUi, MapUiEvent, MapUiEffect> = (
  state,
  event,
  exec,
) => {
  switch (event.type) {
    case "armed":
      return { ...state, armed: event.slug, dismissed: false };
    case "dropped":
      return { ...state, dragging: false };
    case "focused":
      return { ...state, dismissed: false, focused: event.slug };
    case "mapPressed":
      return { ...state, armed: null, focused: null };
    case "unmounted":
      if (state.hovered !== event.id) return state;
  }
  exec.stop(state.hide);
  const next = { ...state, hide: undefined };
  switch (event.type) {
    case "dismissed":
      return { ...next, armed: null, dismissed: true, hovered: null };
    case "dragged":
      return { ...next, armed: null, dragging: true, hovered: null };
    case "hidden":
    case "unmounted":
      return { ...next, hovered: null };
    case "hovered":
      return { ...next, dismissed: false, hovered: event.id };
    case "left":
      return { ...next, hide: exec({ type: "hideLater" }) };
  }
};

/**
 * Finds the marker that holds a maker at the current zoom.
 *
 * @param index - Grouping index.
 * @param markers - Markers in the frame.
 * @param slug - The maker's slug.
 * @returns The pin or group, if one is in the frame.
 */
function markerHolding(
  index: ClusterIndex,
  markers: readonly MapMarker[],
  slug: string,
): MapMarker | undefined {
  return markers.find((marker) =>
    marker.kind === "pin"
      ? marker.maker.slug === slug
      : groupMembers(index, marker.clusterId).some((m) => m.slug === slug),
  );
}

/**
 * Says whether focus has nowhere useful to be: on the page body or the map
 * region itself, as after the focused marker unmounted.
 *
 * @param region - Map region.
 * @returns Whether a marker may take focus.
 */
function focusIsLost(region: HTMLElement | null): boolean {
  const active = document.activeElement;
  return !active || active === document.body || active === region;
}

/**
 * Shows located makers on a pannable, zoomable world map. Nearby makers merge
 * into count groups; same-spot makers fan out at the closest zoom.
 *
 * @param props - Makers, the places to fit, product type names and view callbacks.
 * @returns The map region with its controls, attribution and hint.
 */
export function MakerMap({
  home,
  initialView = null,
  makers,
  onViewSettled,
  productTypes,
}: MakerMapProps) {
  const t = useCatalogCopy();
  const { locale } = useLocale();
  const hintId = useId();
  const index = useMemo(() => buildClusterIndex(makers), [makers]);
  const viewport = useMemo(() => createViewportSource(), []);
  const view = useSyncExternalStore(
    viewport.subscribe,
    viewport.getSnapshot,
    viewport.getServerSnapshot,
  );
  const [ui, dispatch] = useEffectReducer(uiReducer, initialUi, {
    /**
     * Hides the card after the delay unless something cancels it.
     *
     * @param _state - Current UI state.
     * @param _effect - The hide.
     * @param send - Event dispatcher.
     * @param context - Effect lifetime.
     */
    hideLater: (_state, _effect, send, { signal }) => {
      const timer = setTimeout(() => send({ type: "hidden" }), CARD_HIDE_DELAY);
      signal.addEventListener("abort", () => clearTimeout(timer));
    },
  });
  const firstView = useRef(initialView);
  // The places last fitted, so a new `home` with the same places doesn't refit.
  const fitted = useRef<string | null>(null);
  const region = useRef<HTMLDivElement | null>(null);
  // Read through a ref so a parent's new callback doesn't re-attach gestures.
  const settled = useRef(onViewSettled);
  settled.current = onViewSettled;

  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      region.current = node;
      if (!node) return;
      const places = home
        .map(({ latitude, longitude }) => `${latitude},${longitude}`)
        .join(";");
      const refit = fitted.current !== null && fitted.current !== places;
      fitted.current = places;
      return mountMapGestures(node, {
        allPoints: home,
        initialView: firstView.current,
        /** Hides the card. */
        onEscape: () => {
          dispatch({ type: "dismissed" });
        },
        /** Lets the card show again after a pan or zoom. */
        onGestureEnd: () => {
          dispatch({ type: "dropped" });
        },
        /** Hides the card while the map moves. */
        onGestureStart: () => {
          dispatch({ type: "dragged" });
        },
        /**
         * Reports a settled view to the latest callback.
         *
         * @param settledView - The view after the gesture.
         */
        onViewSettled: (settledView) => {
          settled.current?.(settledView);
        },
        refit,
        viewport,
      });
    },
    [dispatch, home, viewport],
  );

  /** Moves focus to the region when the focused marker unmounts and nothing holds its maker. */
  const watchFocus = useCallback(
    (node: HTMLElement) => {
      return () => {
        const id = node.dataset.markerId;
        if (id) dispatch({ type: "unmounted", id });
        if (document.activeElement !== node) return;
        queueMicrotask(() => {
          if (region.current && focusIsLost(region.current))
            region.current.focus({ preventScroll: true });
        });
      };
    },
    [dispatch],
  );
  const markerRef = useCallback(
    (node: HTMLElement | null) => (node ? watchFocus(node) : undefined),
    [watchFocus],
  );
  const holderRef = useCallback(
    (node: HTMLElement | null) => {
      if (!node) return;
      if (focusIsLost(region.current)) node.focus({ preventScroll: true });
      return watchFocus(node);
    },
    [watchFocus],
  );

  /** Closes the card on Esc from anywhere on the page while it shows (WCAG 1.4.13). */
  const cardRef = useCallback(
    (node: HTMLElement | null) => {
      if (!node) return;
      /**
       * Dismisses the card on Esc.
       *
       * @param event - The key event.
       */
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") dispatch({ type: "dismissed" });
      };
      document.addEventListener("keydown", onKeyDown);
      return () => document.removeEventListener("keydown", onKeyDown);
    },
    [dispatch],
  );

  const layout = useMemo(
    () => (view.ready ? layoutMarkers(index, view, view) : null),
    [index, view],
  );
  const holder =
    layout && ui.focused
      ? markerHolding(index, layout.markers, ui.focused)
      : undefined;
  const cardId = ui.dismissed
    ? null
    : (ui.armed ?? (ui.dragging ? null : (ui.hovered ?? holder?.id ?? null)));
  const card = layout?.markers.find(({ id }) => id === cardId);
  const lists = useMemo(
    () => ({
      names: new Intl.ListFormat(locale, { type: "conjunction" }),
      types: new Intl.ListFormat(locale, { style: "short", type: "unit" }),
    }),
    [locale],
  );

  /**
   * Hover handlers for a marker or the card, mouse and pen only.
   *
   * @param id - The marker's id.
   * @returns Pointer enter and leave handlers.
   */
  const hoverProps = (id: string) => ({
    /**
     * Shows the card for a mouse or pen.
     *
     * @param event - Pointer event.
     */
    onPointerEnter: (event: React.PointerEvent) => {
      if (event.pointerType !== "touch") dispatch({ type: "hovered", id });
    },
    /**
     * Hides the card after a delay for a mouse or pen.
     *
     * @param event - Pointer event.
     */
    onPointerLeave: (event: React.PointerEvent) => {
      if (event.pointerType !== "touch") dispatch({ type: "left" });
    },
  });

  return (
    <div className="grid gap-2">
      {/* tabIndex -1: focus falls back here when the focused marker leaves the view. */}
      <div
        aria-label={t("web.makers.map.regionLabel")}
        className="maker-map"
        onBlur={(event) => {
          const area = event.currentTarget;
          if (area.contains(event.relatedTarget)) return;
          // A marker a zoom removes also blurs; focus recovery may bring it back first.
          queueMicrotask(() => {
            if (!area.contains(document.activeElement))
              dispatch({ type: "focused", slug: null });
          });
        }}
        onFocus={(event) => {
          if (
            event.target !== event.currentTarget &&
            !(event.target as Element).closest(".maker-map-marker")
          )
            dispatch({ type: "focused", slug: null });
        }}
        ref={attach}
        role="region"
        tabIndex={-1}
      >
        <MapControls commands={viewport.commands} hintId={hintId} t={t} />
        <div
          className="maker-map-surface"
          onPointerDown={(event) => {
            if (
              !(event.target as Element).closest(
                ".maker-map-marker, .maker-map-card",
              )
            )
              dispatch({ type: "mapPressed" });
          }}
        >
          {view.ready ? (
            <svg aria-hidden="true" className="maker-map-world">
              <g
                transform={`translate(${view.tx} ${view.ty}) scale(${view.k})`}
              >
                {WORLD_LAYERS.map((id) => (
                  <use
                    className={id}
                    height={WORLD_HEIGHT}
                    href={`${worldUrl}#${id}`}
                    key={id}
                    width={WORLD_WIDTH}
                    x={0}
                    y={NORTH_Y}
                  />
                ))}
              </g>
              {layout?.leaders.map(({ from, id, to }) => (
                <line
                  className="maker-map-leader"
                  key={id}
                  x1={from.x}
                  x2={to.x}
                  y1={from.y}
                  y2={to.y}
                />
              ))}
            </svg>
          ) : null}
          <div className="maker-map-markers">
            {layout?.markers.map((marker) => {
              const ref = marker.id === holder?.id ? holderRef : markerRef;
              return marker.kind === "pin" ? (
                <MapPin
                  armed={ui.armed === marker.maker.slug}
                  dispatch={dispatch}
                  hoverProps={hoverProps(marker.id)}
                  key={marker.id}
                  marker={marker}
                  markerRef={ref}
                  t={t}
                />
              ) : (
                <MapGroup
                  dispatch={dispatch}
                  hoverProps={hoverProps(marker.id)}
                  key={marker.id}
                  label={groupLabel(marker, lists.names, t)}
                  marker={marker}
                  markerRef={ref}
                  onZoom={() =>
                    viewport.commands.zoomToGroup(
                      groupMembers(index, marker.clusterId),
                      marker.expansionZoom,
                    )
                  }
                />
              );
            })}
          </div>
          {card ? (
            <MapCard
              cardRef={cardRef}
              frameWidth={view.width}
              hoverProps={hoverProps(card.id)}
              lists={lists}
              marker={card}
              productTypes={productTypes}
              t={t}
            />
          ) : null}
        </div>
      </div>
      <p className="m-0 text-xs text-muted-foreground">
        {formatWithLink(t("web.makers.map.attribution"), "{osmLink}", (key) => (
          <a
            className="underline"
            href="https://www.openstreetmap.org/copyright"
            key={key}
            rel="noreferrer"
            target="_blank"
          >
            {t("web.makers.map.osmLink")}
          </a>
        ))}
      </p>
      <p className="m-0 text-xs text-muted-foreground" id={hintId}>
        {t("web.makers.map.hint")}
      </p>
    </div>
  );
}

/**
 * Splits a translated string around a placeholder and puts a link there.
 *
 * @param text - Translated text that still holds the placeholder.
 * @param placeholder - Placeholder to replace, such as `{osmLink}`.
 * @param link - Renders the link.
 * @returns Text and link nodes.
 */
function formatWithLink(
  text: string,
  placeholder: string,
  link: LinkRenderer,
): React.ReactNode[] {
  return text
    .split(placeholder)
    .flatMap((part, i) => (i === 0 ? [part] : [link(`link-${i}`), part]));
}

/**
 * Names a group for screen readers: count, up to three names, the rest.
 *
 * @param marker - The group.
 * @param names - Conjunction list formatter.
 * @param t - Catalog copy formatter.
 * @returns The accessible name.
 */
function groupLabel(
  marker: GroupMarker,
  names: Intl.ListFormat,
  t: CopyFormatter,
): string {
  const more = marker.count - marker.sample.length;
  return t("web.makers.map.groupLabel", {
    count: marker.count,
    names: names.format([
      ...marker.sample.map(({ name }) => name),
      ...(more > 0 ? [t("web.makers.map.moreNames", { count: more })] : []),
    ]),
  });
}

/** Formats catalog copy for the map. */
type CopyFormatter = ReturnType<typeof useCatalogCopy>;

/**
 * Renders a link inside translated text.
 *
 * @param key - React key for the link.
 * @returns The link node.
 */
type LinkRenderer = (key: string) => React.ReactNode;

/** Pointer handlers that show and hide the card. */
type HoverProps = {
  /**
   * Shows the card for a mouse or pen.
   *
   * @param event - Pointer event.
   */
  onPointerEnter: (event: React.PointerEvent) => void;
  /**
   * Starts the card's hide delay.
   *
   * @param event - Pointer event.
   */
  onPointerLeave: (event: React.PointerEvent) => void;
};

/**
 * Places a marker at its screen position.
 *
 * @param marker - Marker with a screen position.
 * @returns Inline style.
 */
function markerStyle({ x, y }: MapMarker): React.CSSProperties {
  return { transform: `translate(${x}px, ${y}px)` };
}

/**
 * One maker's pin: a link to the maker page. On touch the first tap arms it
 * and shows the card; the second opens the page.
 *
 * @param props - Pin, arming state and handlers.
 * @param props.armed - Whether a first tap armed this pin.
 * @param props.dispatch - UI event dispatcher.
 * @param props.hoverProps - Card hover handlers.
 * @param props.marker - The pin.
 * @param props.markerRef - Focus-tracking ref.
 * @param props.t - Catalog copy formatter.
 * @returns The pin link.
 */
function MapPin({
  armed,
  dispatch,
  hoverProps,
  marker,
  markerRef,
  t,
}: {
  /** Whether a first touch tap armed this pin. */
  armed: boolean;
  /**
   * Sends UI events.
   *
   * @param event - The event.
   */
  dispatch: (event: MapUiEvent) => void;
  /** Card hover handlers. */
  hoverProps: HoverProps;
  /** The pin. */
  marker: PinMarker;
  /** Focus-tracking ref. */
  markerRef: React.RefCallback<HTMLElement>;
  /** Catalog copy formatter. */
  t: CopyFormatter;
}) {
  const pointer = useRef<string | null>(null);
  const { maker } = marker;
  return (
    <Link
      {...hoverProps}
      aria-label={t("web.makers.map.pinLabel", {
        address: maker.place,
        name: maker.name,
      })}
      className="maker-map-marker maker-map-pin"
      data-armed={armed || undefined}
      data-marker-id={marker.id}
      onClick={(event) => {
        const touched = pointer.current === "touch";
        pointer.current = null;
        if (touched && !armed && event.detail > 0) {
          event.preventDefault();
          dispatch({ type: "armed", slug: maker.slug });
        }
      }}
      onFocus={() => dispatch({ type: "focused", slug: maker.slug })}
      onPointerDown={(event) => {
        pointer.current = event.pointerType;
      }}
      params={{ slug: maker.slug }}
      // Pins slide under the cursor while panning, and the maker page is heavy.
      preload={false}
      ref={markerRef}
      style={markerStyle(marker)}
      to="/makers/$slug"
    />
  );
}

/**
 * A round count bubble for nearby makers; activating it zooms until it
 * splits, and focus follows its first member.
 *
 * @param props - Group, label and handlers.
 * @param props.dispatch - UI event dispatcher.
 * @param props.hoverProps - Card hover handlers.
 * @param props.label - Accessible name.
 * @param props.marker - The group.
 * @param props.markerRef - Focus-tracking ref.
 * @param props.onZoom - Zooms to the group's expansion zoom.
 * @returns The group button.
 */
function MapGroup({
  dispatch,
  hoverProps,
  label,
  marker,
  markerRef,
  onZoom,
}: {
  /**
   * Sends UI events.
   *
   * @param event - The event.
   */
  dispatch: (event: MapUiEvent) => void;
  /** Card hover handlers. */
  hoverProps: HoverProps;
  /** Accessible name. */
  label: string;
  /** The group. */
  marker: GroupMarker;
  /** Focus-tracking ref. */
  markerRef: React.RefCallback<HTMLElement>;
  /** Zooms into the group. */
  onZoom: () => void;
}) {
  return (
    <button
      {...hoverProps}
      aria-label={label}
      className="maker-map-marker maker-map-group"
      data-marker-id={marker.id}
      onClick={onZoom}
      onFocus={() =>
        dispatch({ type: "focused", slug: marker.sample[0]?.slug ?? null })
      }
      ref={markerRef}
      style={markerStyle(marker)}
      type="button"
    >
      {marker.count}
    </button>
  );
}

/**
 * The hover, focus or tap card. Screen readers skip it: each marker's name
 * already says the same.
 *
 * @param props - Marker, type names and formatters.
 * @param props.cardRef - Listens for Esc while the card shows.
 * @param props.frameWidth - Frame width, to keep the card inside it.
 * @param props.hoverProps - Keeps the card open while the pointer is over it.
 * @param props.lists - List formatters for names and types.
 * @param props.marker - The marker the card describes.
 * @param props.productTypes - Product types in display order.
 * @param props.t - Catalog copy formatter.
 * @returns The card.
 */
function MapCard({
  cardRef,
  frameWidth,
  hoverProps,
  lists,
  marker,
  productTypes,
  t,
}: {
  /** Listens for Esc while the card shows. */
  cardRef: React.RefCallback<HTMLElement>;
  /** Frame width in pixels. */
  frameWidth: number;
  /** Card hover handlers, so the card stays while the pointer is on it. */
  hoverProps: HoverProps;
  /** List formatters for names and types. */
  lists: {
    /** Conjunction list of names. */
    names: Intl.ListFormat;
    /** Short unit list of type names. */
    types: Intl.ListFormat;
  };
  /** The marker the card describes. */
  marker: MapMarker;
  /** Top-level product types, in chip order. */
  productTypes: readonly MapProductType[];
  /** Catalog copy formatter. */
  t: CopyFormatter;
}) {
  const lines =
    marker.kind === "pin"
      ? [
          marker.maker.place,
          lists.types.format(
            productTypes
              .filter(({ slug }) => marker.maker.productTypes.includes(slug))
              .map(({ name }) => name),
          ),
        ]
      : [
          lists.names.format(
            marker.count > marker.sample.length
              ? [
                  ...marker.sample.map(({ name }) => name),
                  t("web.makers.map.moreNames", {
                    count: marker.count - marker.sample.length,
                  }),
                ]
              : marker.sample.map(({ name }) => name),
          ),
          t("web.makers.map.clickToZoom"),
        ];
  return (
    <div
      {...hoverProps}
      aria-hidden="true"
      className="maker-map-card grid w-fit gap-0.5 rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground"
      data-align={
        marker.x < CARD_HALF_WIDTH
          ? "start"
          : marker.x > frameWidth - CARD_HALF_WIDTH
            ? "end"
            : undefined
      }
      data-below={marker.y < CARD_FLIP_Y || undefined}
      ref={cardRef}
      style={markerStyle(marker)}
    >
      <strong className="font-semibold">
        {marker.kind === "pin"
          ? marker.maker.name
          : t("web.makers.map.group", { count: marker.count })}
      </strong>
      {lines.filter(Boolean).map((line) => (
        <span key={line}>{line}</span>
      ))}
    </div>
  );
}

/**
 * Zoom in, zoom out and show all. They come first in tab order and carry the
 * keyboard hint.
 *
 * @param props - Commands and hint.
 * @param props.commands - Map commands.
 * @param props.hintId - Id of the keyboard hint.
 * @param props.t - Catalog copy formatter.
 * @returns The control group.
 */
function MapControls({
  commands,
  hintId,
  t,
}: {
  /** Map commands. */
  commands: MapCommands;
  /** Id of the keyboard hint. */
  hintId: string;
  /** Catalog copy formatter. */
  t: CopyFormatter;
}) {
  const controls = [
    { icon: faPlus, label: t("web.makers.map.zoomIn"), run: commands.zoomIn },
    {
      icon: faMinus,
      label: t("web.makers.map.zoomOut"),
      run: commands.zoomOut,
    },
    // shortcut: fa-house stands in for fa-expand, swap it once the Kit has fa-expand.
    {
      icon: faHouse,
      label: t("web.makers.map.showAll"),
      run: commands.showAll,
    },
  ];
  return (
    <div
      aria-describedby={hintId}
      aria-label={t("web.makers.map.controlsLabel")}
      className="maker-map-controls"
      role="group"
    >
      {controls.map(({ icon, label, run }) => (
        <Button
          aria-describedby={hintId}
          aria-label={label}
          className="maker-map-control bg-card"
          key={label}
          onClick={run}
          size="icon"
          title={label}
          type="button"
          variant="outline"
        >
          <FontAwesomeIcon aria-hidden="true" icon={icon} />
        </Button>
      ))}
    </div>
  );
}
