import { whenVisible as whenTabVisible } from "./notifications-store";

/** Does nothing; the initial "stop waiting" before any wait starts. */
function noop() {}

/** WebSocket subprotocol the API accepts; matches `liveProtocol` in `apps/api`. */
const liveProtocol = "pocket-trash-notifications";
/** Prefix of the subprotocol that carries the Clerk token; matches `apps/api`. */
const liveTokenPrefix = "bearer.";
/** Close code the API uses when the token, origin, or account is not valid. */
const signInFailedCode = 4401;
/** Longest wait between reconnect attempts. */
const maxReconnectMs = 30_000;
/** Longest wait before refetching after a send to everyone. */
const spreadMs = 5_000;

/** Inputs for one tab's live notification connection. */
export type LiveNotificationsOptions = {
  /** Socket URL; it never carries the token. */
  url: string;
  /**
   * Gets a fresh Clerk session token for each connection.
   *
   * @returns The token, or `null` when signed out.
   */
  getToken(): Promise<string | null>;
  /** Refetches the count, toast, and open notifications page. */
  onRefetch(): void;
  /**
   * Creates the socket.
   *
   * @param url - Socket URL.
   * @param protocols - Offered subprotocols, including the token.
   * @returns The socket.
   */
  createSocket?(url: string, protocols: string[]): WebSocket;
  /**
   * Returns a random number in [0, 1), for jitter.
   *
   * @returns The random number.
   */
  random?(): number;
  /**
   * Runs a callback once the tab is visible, now or later.
   *
   * @param run - Callback.
   * @returns Cleanup that stops waiting.
   */
  whenVisible?(run: () => void): () => void;
};

/**
 * Builds the live socket URL from the API base URL.
 *
 * @param apiUrl - API base URL.
 * @returns The `ws` or `wss` URL of the live endpoint.
 */
export function liveUrl(apiUrl: string) {
  const url = new URL("/api/v0/notifications/live", apiUrl);
  url.protocol = url.protocol === "http:" ? "ws:" : "wss:";
  return url.toString();
}

/**
 * Keeps one live connection open for the signed-in tab. The socket only says when to refetch;
 * content still comes through signed-in requests.
 *
 * @param options - Socket URL, token source, and refetch callback.
 * @returns Stop function that closes the socket and cancels pending work.
 */
export function connectNotificationsLive({
  createSocket = (url, protocols) => new WebSocket(url, protocols),
  getToken,
  onRefetch,
  random = Math.random,
  url,
  whenVisible = whenTabVisible,
}: LiveNotificationsOptions) {
  let stopped = false;
  let stopWaiting: () => void = noop;
  let socket: WebSocket | null = null;
  let attempts = 0;
  // Set by every retry, so the next open catches up on signals the tab could not receive.
  let missed = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  /**
   * Runs a callback later unless the connection stops first.
   *
   * @param run - Callback.
   * @param ms - Delay.
   */
  function later(run: () => void, ms: number) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!stopped) run();
    }, ms);
    timers.add(timer);
  }

  /**
   * Reconnects after a growing, jittered delay, and only from a visible tab, so hidden tabs
   * do not spend the shared request quota during an outage.
   */
  function reconnect() {
    const base = Math.min(maxReconnectMs, 1_000 * 2 ** attempts);
    attempts++;
    missed = true;
    later(
      () => {
        stopWaiting = whenVisible(() => void open());
      },
      base / 2 + (random() * base) / 2,
    );
  }

  /** Opens a socket with a fresh token. Sign-out stops the connection from the provider. */
  async function open() {
    let token: string | null = null;
    try {
      token = await getToken();
    } catch {
      // A failed token request is a network problem; retry below.
    }
    if (stopped) return;
    if (!token) {
      reconnect();
      return;
    }
    const current = createSocket(url, [
      liveProtocol,
      `${liveTokenPrefix}${token}`,
    ]);
    socket = current;
    current.onopen = () => {
      attempts = 0;
      // Signals sent while this tab was not connected are lost, so catch up once.
      if (missed) onRefetch();
      missed = false;
    };
    current.onmessage = ({ data }) => {
      if (data === "refetch") onRefetch();
      // Everyone gets the same signal at once, so tabs spread their refetches.
      else if (data === "refetch-spread") later(onRefetch, random() * spreadMs);
    };
    current.onclose = ({ code }) => {
      if (socket === current) socket = null;
      if (stopped) return;
      if (code === signInFailedCode) stopped = true;
      else reconnect();
    };
  }

  void open();
  return () => {
    stopped = true;
    stopWaiting();
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    socket?.close(1000);
    socket = null;
  };
}
