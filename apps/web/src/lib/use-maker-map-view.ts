import { useCallback } from "react";
import {
  type EffectEntity,
  type EffectReducer,
  useEffectReducer,
} from "use-effect-reducer";
import {
  type MakerMapSearch,
  type MakerMapSearchView,
  roundView,
} from "./maker-map";
import type { MapView } from "./maker-map-projection";

/** How long a view must stay still before the URL records it. */
const SETTLE_DELAY = 300;

/**
 * Identifies a view, or the lack of one.
 *
 * @param view - The URL search or view.
 * @returns A comparable key.
 */
function viewKey({ lat, lng, z }: MakerMapSearch): string {
  return lat === undefined ? "" : `${lat},${lng},${z}`;
}

/** A view waiting for the URL, and the timer or write carrying it. */
type ViewState = {
  /** Bumped by each settled view, so a stale timer writes nothing. */
  generation: number;
  /** Rounded view not yet in the URL. */
  pending: MakerMapSearchView | null;
  /** Key of the view last written, until the URL shows it. */
  sentKey: string | null;
  /** The running timer or write. */
  task?: EffectEntity<ViewState, ViewEvent>;
  /** Key of the URL's view. */
  urlKey: string;
};

/** Something that changes the pending view. */
type ViewEvent =
  | {
      /** The map stopped after a gesture or command. */
      type: "settled";
      /** The rounded view. */
      view: MakerMapSearchView;
    }
  | {
      /** The settle delay passed. */
      type: "elapsed";
      /** The settled view's generation. */
      generation: number;
    }
  | {
      /** A view went to the URL, from the timer or a flush. */
      type: "sent";
      /** Its key. */
      key: string;
    }
  | {
      /** The URL's view changed. */
      type: "urlChanged";
      /** Its key. */
      key: string;
    };

/** Work the reducer asks for. */
type ViewEffect =
  | {
      /** Waits out the settle delay. */
      type: "wait";
      /** The settled view's generation. */
      generation: number;
    }
  | {
      /** Writes the view through the latest committed callback. */
      type: "write";
      /** The view to write. */
      view: MakerMapSearchView;
    };

/**
 * Debounces settled views into URL writes.
 *
 * @param state - The pending view.
 * @param event - What happened.
 * @param exec - Effect queue.
 * @returns The next state.
 */
const reducer: EffectReducer<ViewState, ViewEvent, ViewEffect> = (
  state,
  event,
  exec,
) => {
  if (event.type === "sent") {
    exec.stop(state.task);
    return {
      ...state,
      generation: state.generation + 1,
      pending: null,
      sentKey: event.key,
      task: undefined,
    };
  }
  if (event.type === "urlChanged") {
    if (event.key === state.sentKey)
      return { ...state, sentKey: null, urlKey: event.key };
    // History or a link moved the URL; a view the user left behind is stale.
    exec.stop(state.task);
    return {
      generation: state.generation + 1,
      pending: null,
      sentKey: null,
      urlKey: event.key,
    };
  }
  if (event.type === "elapsed") {
    if (event.generation !== state.generation || !state.pending) return state;
    return {
      ...state,
      pending: null,
      task: exec.replace(state.task, { type: "write", view: state.pending }),
    };
  }
  const generation = state.generation + 1;
  if (viewKey(event.view) === (state.sentKey ?? state.urlKey)) {
    exec.stop(state.task);
    return { ...state, generation, pending: null, task: undefined };
  }
  return {
    ...state,
    generation,
    pending: event.view,
    task: exec.replace(state.task, { type: "wait", generation }),
  };
};

/**
 * Records the map's view in the URL 300 ms after the user stops moving it.
 * `flush` writes an unsaved view at once: with the next search for chips and
 * the search box, or alone before a link leaves the page, so Back returns to
 * the view the user left.
 *
 * @param search - The current URL search.
 * @param write - Replaces the URL search.
 * @returns `onViewSettled` for the map, and `flush`.
 */
export function useMakerMapView(
  search: MakerMapSearch,
  write: (search: MakerMapSearch) => void,
) {
  const urlKey = viewKey(search);
  const [state, dispatch] = useEffectReducer(
    reducer,
    { generation: 0, pending: null, sentKey: null, urlKey },
    {
      /**
       * Waits out the settle delay.
       *
       * @param _state - State that queued the wait.
       * @param effect - The settled view's generation.
       * @param send - Event dispatcher.
       * @returns Timer cleanup.
       */
      wait: (_state, effect, send) => {
        const timer = window.setTimeout(
          () => send({ type: "elapsed", generation: effect.generation }),
          SETTLE_DELAY,
        );
        return () => window.clearTimeout(timer);
      },
      /**
       * Writes the view with the latest search and callback.
       *
       * @param _state - State that queued the write.
       * @param effect - The view.
       * @param send - Event dispatcher.
       * @param context - Write lifetime.
       */
      write: (_state, effect, send, { signal }) => {
        queueMicrotask(() => {
          if (signal.aborted) return;
          send({ type: "sent", key: viewKey(effect.view) });
          write({ ...search, ...effect.view });
        });
      },
    },
  );
  if (urlKey !== state.urlKey) dispatch({ type: "urlChanged", key: urlKey });
  const onViewSettled = useCallback(
    (view: MapView) => dispatch({ type: "settled", view: roundView(view) }),
    [dispatch],
  );
  /**
   * Writes the next search with any unsaved view now.
   *
   * @param next - The next search; omit to write only an unsaved view.
   */
  const flush = (next?: MakerMapSearch) => {
    const view = state.pending;
    if (view) dispatch({ type: "sent", key: viewKey(view) });
    if (view || next) write({ ...(next ?? search), ...view });
  };
  return { flush, onViewSettled };
}
