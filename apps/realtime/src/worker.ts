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
      /** Clerk IDs of the accounts. */
      clerkIds: readonly string[];
    };

/** WebSocket subprotocol the browser offers and the hub accepts. */
const liveProtocol = "pocket-trash-notifications";
/** Header the API sets to the authenticated Clerk ID before forwarding a socket. */
const liveUserHeader = "x-pocket-trash-live-user";
/** Header the API sets to the hub name before forwarding a socket. */
const liveHubHeader = "x-pocket-trash-live-hub";
/** Most sockets one hub object accepts. */
const maxHubSockets = 32_768;

/** Row of the hub object's single-row `hub` table. */
type HubRow = {
  /** Hub name saved on the object's first health check. */
  name: string;
};

/**
 * SQLite-backed Durable Object that holds every live notification socket, tagged by Clerk ID.
 * Sockets use the Hibernation API, so an idle hub costs no duration.
 */
export class NotificationHub extends DurableObject<Env> {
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
   * @param request - Upgrade request carrying the user header.
   * @returns The upgraded socket, or an error status.
   */
  override async fetch(request: Request): Promise<Response> {
    const user = request.headers.get(liveUserHeader);
    if (request.headers.get("upgrade") !== "websocket" || !user)
      return new Response(null, { status: 400 });
    if (this.ctx.getWebSockets().length >= maxHubSockets)
      return new Response(null, { status: 503 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [user]);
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
        : [...new Set(target.clerkIds)].flatMap((id) =>
            this.ctx.getWebSockets(id),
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

  /** Ignores client messages; the socket only carries refetch signals to the browser. */
  override webSocketMessage() {}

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
   * @param request - Upgrade request from the API with the hub and user headers.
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
