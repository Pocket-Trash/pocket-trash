import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";

/** Result of a realtime health check. */
export type RealtimeHealth = {
  /** Hub name stored by the object the first time it was reached. */
  hub: string;
};

/** Who a push reaches. */
export type RealtimePushTarget =
  | {
      /** Every open socket in the hub. */
      type: "everyone";
    }
  | {
      /** Only the sockets of these accounts. */
      type: "users";
      /** The accounts' socket tags: hashed Clerk IDs from the API, never raw IDs. */
      tags: readonly string[];
    };

/** WebSocket subprotocol the browser offers and the hub accepts. */
const liveProtocol = "pocket-trash-notifications";
/**
 * Header the API sets to the account's socket tag (a hashed Clerk ID) before forwarding a socket.
 * Its name contains `key`, so Workers Logs redacts the value.
 */
const liveTagHeader = "x-pocket-trash-live-key";
/** Header the API sets to the hub name before forwarding a socket. */
const liveHubHeader = "x-pocket-trash-live-hub";
/** Most sockets one hub object accepts. */
const maxHubSockets = 32_768;
/**
 * Most sockets one account may hold, so one account cannot fill the hub. High, because sockets
 * from sleeping devices stay counted until Cloudflare notices they are gone.
 */
const maxAccountSockets = 100;

/** Row of the hub object's single-row `hub` table. */
type HubRow = {
  /** Hub name saved on the object's first health check. */
  name: string;
};

/**
 * SQLite-backed Durable Object that holds every live notification socket, tagged by hashed
 * Clerk ID.
 * Sockets use the Hibernation API, so an idle hub costs no duration.
 */
export class NotificationHub extends DurableObject<Env> {
  /**
   * Answers a tab's `ping` with `pong` without waking the hibernated object, so a woken tab
   * can tell a live socket from a dead one.
   *
   * @param ctx - Durable Object state.
   * @param env - Worker bindings.
   */
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong"),
    );
  }

  /**
   * Confirms the object runs on SQLite storage and reports the hub it belongs to.
   *
   * @param hub - Hub name the caller addressed.
   * @returns The hub name saved on the first call, so a shared object shows another caller's name.
   */
  health(hub: string): RealtimeHealth {
    const { sql } = this.ctx.storage;
    sql.exec("CREATE TABLE IF NOT EXISTS hub (name TEXT NOT NULL)");
    const saved = sql.exec<HubRow>("SELECT name FROM hub").toArray()[0];
    if (saved) return { hub: saved.name };
    sql.exec("INSERT INTO hub (name) VALUES (?)", hub);
    return { hub };
  }

  /**
   * Accepts a socket the API already authenticated.
   *
   * @param request - Upgrade request carrying the tag header.
   * @returns The upgraded socket, or an error status.
   */
  override async fetch(request: Request): Promise<Response> {
    const tag = request.headers.get(liveTagHeader);
    if (request.headers.get("upgrade") !== "websocket" || !tag)
      return new Response(null, { status: 400 });
    if (this.ctx.getWebSockets(tag).length >= maxAccountSockets)
      return new Response(null, { status: 429 });
    if (this.ctx.getWebSockets().length >= maxHubSockets)
      return new Response(null, { status: 503 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [tag]);
    return new Response(null, {
      headers: { "sec-websocket-protocol": liveProtocol },
      status: 101,
      webSocket: pair[0],
    });
  }

  /**
   * Tells the target's open tabs to refetch. Everyone pushes ask tabs to spread their refetch.
   *
   * @param target - Accounts to reach, or everyone.
   * @returns How many sockets got the message.
   */
  push(target: RealtimePushTarget): number {
    const sockets =
      target.type === "everyone"
        ? this.ctx.getWebSockets()
        : [...new Set(target.tags)].flatMap((tag) =>
            this.ctx.getWebSockets(tag),
          );
    const message = target.type === "everyone" ? "refetch-spread" : "refetch";
    let sent = 0;
    for (const socket of sockets) {
      try {
        socket.send(message);
        sent++;
      } catch {
        // A socket that closed mid-push reconnects and refetches on its own.
      }
    }
    return sent;
  }

  /**
   * Closes a socket that sends anything besides the auto-answered `ping`: signals only go to
   * the browser, and client messages would spend the shared Durable Object request quota.
   *
   * @param socket - Socket that sent a message.
   */
  override webSocketMessage(socket: WebSocket) {
    socket.close(1008, "Unexpected message.");
  }

  /**
   * Completes the close handshake.
   *
   * @param socket - Closing socket.
   * @param code - Close code from the browser.
   * @param reason - Close reason from the browser.
   */
  override webSocketClose(socket: WebSocket, code: number, reason: string) {
    try {
      socket.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // Already closed.
    }
  }
}

/** Entry point the API reaches through its `REALTIME` service binding; it has no public URL. */
export default class Realtime extends WorkerEntrypoint<Env> {
  /**
   * Checks the named hub object.
   *
   * @param hub - Hub name; each API preview passes its own so previews never share state.
   * @returns The hub object's health.
   */
  async health(hub: string): Promise<RealtimeHealth> {
    return await this.env.NOTIFICATION_HUB.getByName(hub).health(hub);
  }

  /**
   * Forwards an authenticated socket to its hub.
   *
   * @param request - Upgrade request from the API with the hub and tag headers.
   * @returns The hub's upgrade response.
   */
  override async fetch(request: Request): Promise<Response> {
    const hub = request.headers.get(liveHubHeader);
    if (!hub) return new Response(null, { status: 400 });
    return await this.env.NOTIFICATION_HUB.getByName(hub).fetch(request);
  }

  /**
   * Tells the target's open tabs in one hub to refetch.
   *
   * @param hub - Hub name.
   * @param target - Accounts to reach, or everyone.
   * @returns How many sockets got the message.
   */
  async push(hub: string, target: RealtimePushTarget): Promise<number> {
    return await this.env.NOTIFICATION_HUB.getByName(hub).push(target);
  }
}
