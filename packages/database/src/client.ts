import { Client, type ClientConfig, Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import * as schema from "./schema/index.js";

/** Configuration required to create the shared database client. */
export type DatabaseConfig = {
  /** PostgreSQL connection URL. */
  databaseUrl: string;
};

/**
 * Creates a Drizzle client with the Pocket Trash schema attached.
 *
 * @param config - Database connection configuration.
 * @returns A schema-aware Drizzle database client.
 * @throws When the database URL is empty.
 */
export function createDb({ databaseUrl }: DatabaseConfig) {
  if (!databaseUrl) {
    throw new Error("Database configuration requires databaseUrl.");
  }

  const pool = new Pool({ connectionString: databaseUrl });
  // Neon overrides the constructor option, so select the local client on the pool.
  if (new URL(databaseUrl).hostname === "127.0.0.1")
    Object.assign(pool, { Client: LocalClient });
  return drizzle({
    client: pool,
    relations: schema.relations,
  });
}

/** Schema-aware database client returned by {@link createDb}. */
export type Database = ReturnType<typeof createDb>;

/** Neon transport for a loopback Postgres with a WebSocket proxy on the next port. */
class LocalClient extends Client {
  /**
   * Keeps local transport settings on this connection, leaving remote pools unchanged.
   * @param config - Pool connection settings.
   */
  constructor(config?: ClientConfig) {
    super(config);
    /**
     * Routes to the proxy beside the database, so migrations and the app share one URL.
     * @param host - Loopback database host.
     * @param port - Database TCP port.
     * @returns Proxy address.
     */
    this.neonConfig.wsProxy = (host, port) =>
      `${host}:${Number(port) + 1}/v1?address=postgres:5432`;
    this.neonConfig.useSecureWebSocket = false;
    this.neonConfig.pipelineConnect = false;
  }
}
