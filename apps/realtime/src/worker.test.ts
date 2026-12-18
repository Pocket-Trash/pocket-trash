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
 * Creates a hub over sockets tagged by Clerk ID.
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
  const ctx = {
    acceptWebSocket: vi.fn(),
    /**
     * Lists sockets, optionally by tag.
     *
     * @param tag - Clerk ID tag.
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
  it("signals only the chosen accounts' tabs, once each", () => {
    const a1 = socket();
    const a2 = socket();
    const b = socket();
    const { hub: target } = hub({ a: [a1.socket, a2.socket], b: [b.socket] });

    expect(
      target.push({ clerkIds: ["a", "a", "missing"], type: "users" }),
    ).toBe(2);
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

    expect(target.push({ clerkIds: ["a"], type: "users" })).toBe(1);
    expect(open.sent).toEqual(["refetch"]);
  });

  it("refuses an upgrade without the API's user header", async () => {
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
