import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({
  /** Stand-in base class that keeps the state object. */
  DurableObject: class {
    /**
     * Keeps the state object.
     *
     * @param ctx - Durable Object state.
     */
    constructor(readonly ctx: unknown) {}
  },
  /** Stand-in entry point base class. */
  WorkerEntrypoint: class {},
}));

const { NotificationHub } = await import("./worker.js");

/**
 * Creates a socket stand-in that records what it was sent.
 *
 * @returns The socket and its sent messages.
 */
function socket() {
  const sent: string[] = [];
  return {
    sent,
    socket: {
      /**
       * Records a message.
       *
       * @param message - Sent message.
       */
      send: (message: string) => {
        sent.push(message);
      },
    },
  };
}

/**
 * Creates a hub over sockets tagged by hashed Clerk ID.
 *
 * @param tagged - Sockets by tag.
 * @returns The hub.
 */
function hub(
  tagged: Record<
    string,
    {
      /**
       * Sends a message.
       *
       * @param message - Message.
       */
      send(message: string): void;
    }[]
  >,
) {
  vi.stubGlobal(
    "WebSocketRequestResponsePair",
    /** Stand-in pair that keeps its request and response. */
    class {
      /**
       * Keeps the pair.
       *
       * @param request - Message to answer.
       * @param response - Answer.
       */
      constructor(
        readonly request: string,
        readonly response: string,
      ) {}
    },
  );
  const ctx = {
    acceptWebSocket: vi.fn(),
    setWebSocketAutoResponse: vi.fn(),
    /**
     * Lists sockets, optionally by tag.
     *
     * @param tag - Socket tag.
     * @returns Matching sockets.
     */
    getWebSockets: (tag?: string) =>
      tag ? (tagged[tag] ?? []) : Object.values(tagged).flat(),
  };
  return {
    ctx,
    hub: new NotificationHub(ctx as never, {} as never),
  };
}

describe("notification hub", () => {
  it("answers ping with pong without waking the hub", () => {
    const { ctx } = hub({});
    expect(ctx.setWebSocketAutoResponse).toHaveBeenCalledWith({
      request: "ping",
      response: "pong",
    });
  });

  it("signals only the chosen accounts' tabs, once each", () => {
    const a1 = socket();
    const a2 = socket();
    const b = socket();
    const { hub: target } = hub({ a: [a1.socket, a2.socket], b: [b.socket] });

    expect(target.push({ tags: ["a", "a", "missing"], type: "users" })).toBe(2);
    expect(a1.sent).toEqual(["refetch"]);
    expect(a2.sent).toEqual(["refetch"]);
    expect(b.sent).toEqual([]);
  });

  it("asks every tab to spread its refetch after a send to everyone", () => {
    const a = socket();
    const b = socket();
    const { hub: target } = hub({ a: [a.socket], b: [b.socket] });

    expect(target.push({ type: "everyone" })).toBe(2);
    expect([...a.sent, ...b.sent]).toEqual([
      "refetch-spread",
      "refetch-spread",
    ]);
  });

  it("skips a socket that closed mid-push", () => {
    const open = socket();
    const { hub: target } = hub({
      a: [
        {
          /**
           * Fails like a socket that just closed.
           *
           * @throws Always.
           */
          send: () => {
            throw new Error("closed");
          },
        },
        open.socket,
      ],
    });

    expect(target.push({ tags: ["a"], type: "users" })).toBe(1);
    expect(open.sent).toEqual(["refetch"]);
  });

  it("accepts a tagged socket and echoes the live protocol", async () => {
    const pair = [{ side: "browser" }, { side: "hub" }];
    vi.stubGlobal(
      "WebSocketPair",
      /** Stand-in pair constructor. */
      function WebSocketPair() {
        return pair;
      },
    );
    vi.stubGlobal(
      "Response",
      /** Stand-in response that keeps its init, since Node refuses status 101. */
      class {
        /**
         * Keeps the response init.
         *
         * @param _body - Body.
         * @param init - Status, headers, and socket.
         */
        constructor(
          _body: unknown,
          readonly init: ResponseInit & {
            /** Browser side of the socket. */
            webSocket?: unknown;
          },
        ) {}
      },
    );
    const { ctx, hub: target } = hub({});
    const response = (await target.fetch(
      new Request("https://realtime.internal/live", {
        headers: { upgrade: "websocket", "x-pocket-trash-live-key": "t1" },
      }),
    )) as unknown as {
      /** Recorded init. */
      init: ResponseInit & {
        /** Browser side of the socket. */
        webSocket?: unknown;
      };
    };
    vi.unstubAllGlobals();

    expect(ctx.acceptWebSocket).toHaveBeenCalledWith(pair[1], ["t1"]);
    expect(response.init).toMatchObject({
      headers: { "sec-websocket-protocol": "pocket-trash-notifications" },
      status: 101,
      webSocket: pair[0],
    });
  });

  it("refuses a socket past the per-account limit", async () => {
    const { ctx, hub: target } = hub({
      t1: Array.from({ length: 100 }, () => socket().socket),
    });

    const response = await target.fetch(
      new Request("https://realtime.internal/live", {
        headers: { upgrade: "websocket", "x-pocket-trash-live-key": "t1" },
      }),
    );

    expect(response.status).toBe(429);
    expect(ctx.acceptWebSocket).not.toHaveBeenCalled();
  });

  it("closes a socket that sends a message", () => {
    const close = vi.fn();
    hub({}).hub.webSocketMessage({ close } as never);
    expect(close).toHaveBeenCalledWith(1008, "Unexpected message.");
  });

  it("refuses an upgrade without the API's tag header", async () => {
    const { ctx, hub: target } = hub({});

    const response = await target.fetch(
      new Request("https://realtime.internal/live", {
        headers: { upgrade: "websocket" },
      }),
    );

    expect(response.status).toBe(400);
    expect(ctx.acceptWebSocket).not.toHaveBeenCalled();
  });
});
