/** @vitest-environment jsdom */

import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MakerMapSearch } from "./maker-map";
import { useMakerMapView } from "./use-maker-map-view";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** The hook's controls, captured by the harness. */
let controls: ReturnType<typeof useMakerMapView> | undefined;

/**
 * Exposes the hook's controls while rendering no UI.
 *
 * @param props - Current search and the write callback.
 * @param props.search - Current URL search.
 * @param props.write - Replacement navigation.
 * @returns `null`.
 */
function Harness({
  search,
  write,
}: {
  /** Current URL search. */
  search: MakerMapSearch;
  /**
   * Replacement navigation.
   *
   * @param search - The next URL search.
   */
  write: (search: MakerMapSearch) => void;
}) {
  controls = useMakerMapView(search, write);
  return null;
}

/** A view near Toronto. */
const toronto = { latitude: 43.65432, longitude: -79.3811, zoom: 5.26 };

describe("useMakerMapView", () => {
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    controls = undefined;
    vi.useRealTimers();
  });

  /**
   * Renders the harness in StrictMode.
   *
   * @param search - Current URL search.
   * @param write - Replacement navigation.
   */
  const render = (
    search: MakerMapSearch,
    write: (search: MakerMapSearch) => void,
  ) => {
    act(() =>
      root.render(
        <StrictMode>
          <Harness search={search} write={write} />
        </StrictMode>,
      ),
    );
  };

  it("writes the latest settled view 300 ms after it settles", async () => {
    const write = vi.fn();
    render({ q: "lathe" }, write);
    act(() => controls?.onViewSettled({ ...toronto, zoom: 3 }));
    await act(() => vi.advanceTimersByTimeAsync(200));
    act(() => controls?.onViewSettled(toronto));
    await act(() => vi.advanceTimersByTimeAsync(299));
    expect(write).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(write).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledWith({
      lat: 43.654,
      lng: -79.381,
      q: "lathe",
      z: 5.3,
    });
  });

  it("writes nothing when the view matches the URL", async () => {
    const write = vi.fn();
    render({ lat: 43.654, lng: -79.381, z: 5.3 }, write);
    act(() => controls?.onViewSettled(toronto));
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(write).not.toHaveBeenCalled();
  });

  it("writes nothing for a view it just wrote, before the URL shows it", async () => {
    const write = vi.fn();
    render({}, write);
    act(() => controls?.onViewSettled(toronto));
    await act(() => vi.advanceTimersByTimeAsync(300));
    act(() => controls?.onViewSettled({ ...toronto, latitude: 43.6541 }));
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(write).toHaveBeenCalledOnce();
  });

  it("drops a pending view when the URL's view changes elsewhere", async () => {
    const write = vi.fn();
    render({}, write);
    act(() => controls?.onViewSettled(toronto));
    await act(() => vi.advanceTimersByTimeAsync(100));
    render({ lat: 10, lng: 20, z: 2 }, write);
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(write).not.toHaveBeenCalled();
  });

  it("flushes a pending view into the next write", async () => {
    const write = vi.fn();
    render({ q: "lathe" }, write);
    act(() => controls?.onViewSettled(toronto));
    await act(() => vi.advanceTimersByTimeAsync(100));
    act(() => controls?.flush({ q: "lathe", types: "pen" }));
    expect(write).toHaveBeenCalledWith({
      lat: 43.654,
      lng: -79.381,
      q: "lathe",
      types: "pen",
      z: 5.3,
    });
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(write).toHaveBeenCalledOnce();
  });

  it("flushes nothing before a link leaves when no view is pending", () => {
    const write = vi.fn();
    render({ q: "lathe" }, write);
    act(() => controls?.flush());
    expect(write).not.toHaveBeenCalled();
  });
});
