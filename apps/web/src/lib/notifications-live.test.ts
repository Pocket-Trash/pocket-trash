import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectNotificationsLive, liveUrl } from "./notifications-live";

/**
 * Socket event handler, or `null` before the client sets one.
 *
 * @template Event - Event shape.
 * @param event - Event.
 */
type Handler<Event> = ((event: Event) => void) | null;

/** Minimal browser socket that tests drive by hand. */
class FakeSocket {
  /** Every socket created in the current test. */
  static all: FakeSocket[] = [];
  /** Close handler the client sets. */
  onclose: Handler<Pick<CloseEvent, "code">> = null;
  /** Message handler the client sets. */
  onmessage: Handler<Pick<MessageEvent, "data">> = null;
  /** Open handler the client sets. */
  onopen: Handler<void> = null;
  /** Close code the client sent, if any. */
  closed: number | null = null;
  /** Open, as far as the client can tell. */
  readyState = 1;
  /** Messages the client sent. */
  sent: string[] = [];

  /**
   * Records a new socket.
   *
   * @param url - Socket URL.
   * @param protocols - Offered subprotocols.
   */
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    FakeSocket.all.push(this);
  }

  /**
   * Records a sent message.
   *
   * @param message - Message.
   */
  send(message: string) {
    this.sent.push(message);
  }

  /**
   * Closes the socket.
   *
   * @param code - Close code.
   */
  close(code = 1000) {
    this.closed = code;
  }
}

/**
 * Lets queued promise callbacks run.
 *
 * @returns Completion after pending microtasks.
 */
const flush = () => vi.advanceTimersByTimeAsync(0);

describe("live notifications", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
  });
  afterEach(() => vi.useRealTimers());

  /**
   * Starts a connection with fakes.
   *
   * @param getToken - Token source.
   * @param whenVisible - Visibility gate; runs at once by default.
   * @returns The refetch spy, the stop function, and a wake trigger.
   */
  function start(
    getToken: () => Promise<string | null> = vi.fn(async () => "token-1"),
    whenVisible: (run: () => void) => () => void = (run) => {
      run();
      return () => {};
    },
  ) {
    const onRefetch = vi.fn();
    let wake: () => void = vi.fn();
    const stop = connectNotificationsLive({
      /**
       * Creates a fake socket.
       *
       * @param url - Socket URL.
       * @param protocols - Offered subprotocols.
       * @returns The fake, typed as a socket.
       */
      createSocket: (url, protocols) =>
        new FakeSocket(url, protocols) as unknown as WebSocket,
      getToken,
      onRefetch,
      /**
       * Returns a fixed jitter.
       *
       * @returns One half.
       */
      random: () => 0.5,
      url: "wss://api.test/api/v0/notifications/live",
      /**
       * Keeps the wake callback for the test to fire.
       *
       * @param check - Wake callback.
       * @returns Cleanup.
       */
      watchWake: (check) => {
        wake = check;
        return vi.fn();
      },
      whenVisible,
    });
    return {
      getToken,
      onRefetch,
      stop,
      /**
       * Fires the wake callback.
       *
       * @returns Nothing.
       */
      wake: () => wake(),
    };
  }

  it("builds the socket URL without a token", () => {
    expect(liveUrl("https://api.test/")).toBe(
      "wss://api.test/api/v0/notifications/live",
    );
    expect(liveUrl("http://localhost:8787")).toBe(
      "ws://localhost:8787/api/v0/notifications/live",
    );
  });

  it("sends the token as a subprotocol and refetches on a signal", async () => {
    const { onRefetch } = start();
    await flush();
    const socket = FakeSocket.all[0];
    expect(socket?.url).not.toContain("token");
    expect(socket?.protocols).toEqual([
      "pocket-trash-notifications",
      "bearer.token-1",
    ]);
    socket?.onopen?.();
    expect(onRefetch).not.toHaveBeenCalled();
    socket?.onmessage?.({ data: "refetch" });
    expect(onRefetch).toHaveBeenCalledOnce();
    socket?.onmessage?.({ data: "something else" });
    expect(onRefetch).toHaveBeenCalledOnce();
  });

  it("spreads an everyone refetch over a few seconds", async () => {
    const { onRefetch } = start();
    await flush();
    FakeSocket.all[0]?.onmessage?.({ data: "refetch-spread" });
    expect(onRefetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_500);
    expect(onRefetch).toHaveBeenCalledOnce();
  });

  it("reconnects with a fresh token, growing delays, and a catch-up refetch", async () => {
    const tokens = ["token-1", "token-2", "token-3"];
    const { onRefetch } = start(vi.fn(async () => tokens.shift() ?? null));
    await flush();
    FakeSocket.all[0]?.onopen?.();
    FakeSocket.all[0]?.onclose?.({ code: 1006 });
    await vi.advanceTimersByTimeAsync(749);
    expect(FakeSocket.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.all[1]?.protocols[1]).toBe("bearer.token-2");
    FakeSocket.all[1]?.onclose?.({ code: 1006 });
    await vi.advanceTimersByTimeAsync(1_499);
    expect(FakeSocket.all).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    FakeSocket.all[2]?.onopen?.();
    expect(onRefetch).toHaveBeenCalledOnce();
  });

  it("retries a failed token request instead of stopping", async () => {
    const getToken = vi
      .fn<() => Promise<string | null>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue("token-2");
    start(getToken);
    await flush();
    expect(FakeSocket.all).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(750);
    expect(FakeSocket.all[0]?.protocols[1]).toBe("bearer.token-2");
  });

  it("catches up when the first connection fails and a retry opens", async () => {
    const { onRefetch } = start();
    await flush();
    FakeSocket.all[0]?.onclose?.({ code: 1006 });
    await vi.advanceTimersByTimeAsync(750);
    FakeSocket.all[1]?.onopen?.();
    expect(onRefetch).toHaveBeenCalledOnce();
  });

  it("keeps a socket that answers a wake ping", async () => {
    const { onRefetch, wake } = start();
    await flush();
    const socket = FakeSocket.all[0];
    socket?.onopen?.();
    wake();
    wake();
    expect(socket?.sent).toEqual(["ping"]);
    socket?.onmessage?.({ data: "pong" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(onRefetch).not.toHaveBeenCalled();
  });

  it("replaces a socket that stays silent after a wake ping, then catches up", async () => {
    const { onRefetch, wake } = start();
    await flush();
    const dead = FakeSocket.all[0];
    dead?.onopen?.();
    wake();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(dead?.closed).toBe(1000);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1]?.onopen?.();
    expect(onRefetch).toHaveBeenCalledOnce();

    dead?.onclose?.({ code: 1006 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("waits for a visible tab before replacing a silent socket", async () => {
    const pending: Array<() => void> = [];
    const { wake } = start(undefined, (run) => {
      pending.push(run);
      return () => {};
    });
    await flush();
    FakeSocket.all[0]?.onopen?.();
    wake();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(FakeSocket.all).toHaveLength(1);
    pending[0]?.();
    await flush();
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("stops after a sign-in failure", async () => {
    start();
    await flush();
    FakeSocket.all[0]?.onclose?.({ code: 4401 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("retries a missing token, since sign-out closes the connection elsewhere", async () => {
    const getToken = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValue("token-2");
    start(getToken);
    await vi.advanceTimersByTimeAsync(750);
    expect(FakeSocket.all[0]?.protocols[1]).toBe("bearer.token-2");
  });

  it("waits for a visible tab before reconnecting", async () => {
    let show: () => void = vi.fn();
    const { stop } = start(undefined, (run) => {
      show = run;
      return () => {
        show = vi.fn();
      };
    });
    await flush();
    FakeSocket.all[0]?.onclose?.({ code: 1006 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    show();
    await flush();
    expect(FakeSocket.all).toHaveLength(2);

    FakeSocket.all[1]?.onclose?.({ code: 1006 });
    await vi.advanceTimersByTimeAsync(60_000);
    stop();
    show();
    await flush();
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("closes the socket and cancels pending work when stopped", async () => {
    const { onRefetch, stop } = start();
    await flush();
    const socket = FakeSocket.all[0];
    socket?.onmessage?.({ data: "refetch-spread" });
    stop();
    expect(socket?.closed).toBe(1000);
    socket?.onclose?.({ code: 1000 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onRefetch).not.toHaveBeenCalled();
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("drops a socket that opens after it was stopped", async () => {
    let resolve: (token: string) => void = vi.fn();
    const { stop } = start(
      vi.fn(
        () =>
          new Promise<string>((done) => {
            resolve = done;
          }),
      ),
    );
    stop();
    resolve("late");
    await flush();
    expect(FakeSocket.all).toHaveLength(0);
  });
});
