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
}: LiveNotificationsOptions) {
  let stopped = false;
  let socket: WebSocket | null = null;
  let attempts = 0;
  let connectedBefore = false;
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

  /** Reconnects after a growing, jittered delay. */
  function reconnect() {
    const base = Math.min(maxReconnectMs, 1_000 * 2 ** attempts);
    attempts++;
    later(() => void open(), base / 2 + (random() * base) / 2);
  }

  /** Opens a socket with a fresh token, or stops when signed out. */
  async function open() {
    let token: string | null;
    try {
      token = await getToken();
    } catch {
      // A failed token request is a network problem, not a sign-out.
      if (!stopped) reconnect();
      return;
    }
    if (stopped) return;
    if (!token) {
      stopped = true;
      return;
    }
    const current = createSocket(url, [
      liveProtocol,
      `${liveTokenPrefix}${token}`,
    ]);
    socket = current;
    current.onopen = () => {
      attempts = 0;
      // Signals sent while this tab was disconnected are lost, so catch up once.
      if (connectedBefore) onRefetch();
      connectedBefore = true;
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
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    socket?.close(1000);
    socket = null;
  };
}
