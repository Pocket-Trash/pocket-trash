import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";

/** Result of a realtime health check. */
export type RealtimeHealth = {
  /** Hub name stored by the object the first time it was reached. */
  hub: string;
};

/** Row of the hub object's single-row `hub` table. */
type HubRow = {
  /** Hub name saved on the object's first health check. */
  name: string;
};

/** SQLite-backed Durable Object that will hold every live notification socket. */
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
}

/** RPC entrypoint the API reaches through its `REALTIME` service binding. */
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
}
