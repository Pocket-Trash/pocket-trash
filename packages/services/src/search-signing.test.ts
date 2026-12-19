import { describe, expect, it, vi } from "vitest";

/** Signer arguments passed to the database services. */
const signers = vi.hoisted(() => [] as unknown[]);

vi.mock("./db/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./db/index.js")>();
  return {
    ...actual,
    /**
     * Records the search signer, then builds the real services.
     *
     * @param args - Database services arguments.
     * @returns Database services.
     */
    createDbServices: (...args: Parameters<typeof actual.createDbServices>) => {
      signers.push(args[2]);
      return actual.createDbServices(...args);
    },
  };
});

import { createServices } from "./index.js";

/** Database and logger settings every case shares. */
const base = {
  db: { databaseUrl: "postgres://user:pass@example.test:5432/db" },
  logger: { app: "api" as const, environment: "test", transports: [] },
};

describe("search image signing", () => {
  it("signs search images from the CDN settings alone", async () => {
    signers.length = 0;
    createServices().configure({
      ...base,
      cdn: { cdnBaseUrl: "https://cdn.example.test", tokenKey: "key" },
    });
    const sign = signers[0] as (objectPath: string) => Promise<string>;
    const url = new URL(await sign("images/products/1/a.jpg"));
    expect(url.origin).toBe("https://cdn.example.test");
    expect(url.pathname).toBe("/images/products/1/a.jpg");
    expect(url.searchParams.get("token_ignore_params")).toBe("true");
    expect(url.searchParams.get("token")).toMatch(/^HS256-/u);
  });

  it("leaves search images unsigned without CDN settings", () => {
    signers.length = 0;
    createServices().configure(base);
    expect(signers).toEqual([undefined]);
  });
});
