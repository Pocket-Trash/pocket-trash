import { type Client, Pool } from "@neondatabase/serverless";
import { describe, expect, it } from "vitest";
import { createDb } from "./client.js";

describe("database client", () => {
  it("uses the transaction-capable Neon pool", async () => {
    const db = createDb({
      databaseUrl: "postgres://user:password@example.com/pocket_trash",
    });

    expect(db.$client).toBeInstanceOf(Pool);
    await db.$client.end();
  });

  it.each([
    ["127.0.0.1:4010", "127.0.0.1:4011/v1?address=postgres:5432"],
    ["example.com:4010", undefined],
  ])(
    "routes %s through the loopback proxy only when local",
    async (host, expected) => {
      const databaseUrl = `postgresql://user:password@${host}/pocket_trash`;
      const db = createDb({ databaseUrl });
      const { Client: PoolClient } = db.$client as unknown as {
        /** Connection class the pool creates. */
        Client: typeof Client;
      };
      const client = new PoolClient(databaseUrl);
      const { useSecureWebSocket, wsProxy } = client.neonConfig;
      const address =
        typeof wsProxy === "function"
          ? wsProxy(client.host, client.port)
          : wsProxy;

      if (expected) expect(address).toBe(expected);
      else expect(address).not.toContain("address=postgres:5432");
      expect(useSecureWebSocket).toBe(!expected);
      await db.$client.end();
    },
  );
});
