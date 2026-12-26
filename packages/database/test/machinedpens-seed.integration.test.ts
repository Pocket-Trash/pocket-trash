import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seedCatalog } from "../scripts/seed.js";
import { machinedpensMakers } from "../scripts/seed-data/machinedpens-makers.js";
import type { Database } from "../src/client.js";
import * as schema from "../src/schema/index.js";
import { maker } from "../src/schema/index.js";

describe("machinedpens maker seed", () => {
  const client = new PGlite();
  const db = drizzle({
    client,
    relations: schema.relations,
  }) as unknown as Database;
  const warnings: unknown[][] = [];

  beforeAll(async () => {
    const folder = fileURLToPath(new URL("../drizzle", import.meta.url));
    await migratePglite(drizzle({ client }), { migrationsFolder: folder });
    vi.spyOn(console, "warn").mockImplementation((...args) => {
      warnings.push(args);
    });
    // The scraper's row for Matthew Martin Makes, under the name it scrapes.
    await db.insert(maker).values({
      name: "Matthew Martin",
      rootUrl: "https://www.matthewmartinmakes.com",
      slug: "matthew-martin",
    });
    await seedCatalog(db);
  }, 60_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await client.close();
  });

  /**
   * Reads every maker by slug.
   *
   * @returns Stored makers keyed by slug.
   */
  async function makersBySlug() {
    const rows = await db
      .select({
        city: maker.addressCity,
        country: maker.addressCountryCode,
        latitude: maker.latitude,
        longitude: maker.longitude,
        name: maker.name,
        rootUrl: maker.rootUrl,
        slug: maker.slug,
      })
      .from(maker);
    return new Map(rows.map((row) => [row.slug, row]));
  }

  it("seeds every machinedpens maker once, 60 of them with a pin", async () => {
    const makers = await makersBySlug();
    const seeded = machinedpensMakers.map(({ slug }) => makers.get(slug));
    expect(seeded.every(Boolean)).toBe(true);
    expect(seeded.filter((row) => row?.latitude != null)).toHaveLength(60);
    expect(warnings).toEqual([]);
  });

  it("gives makers that publish no city no location", async () => {
    const makers = await makersBySlug();
    for (const slug of [
      "q3d",
      "tuff-writer",
      "mig-shed",
      "that-dutch-pen-guy",
      "the-sjv-workshop",
      "hungoblin",
      "kasama",
    ])
      expect(makers.get(slug)).toMatchObject({
        city: null,
        country: null,
        latitude: null,
      });
  });

  it("keeps an existing maker's name and website and adds its city", async () => {
    expect((await makersBySlug()).get("matthew-martin")).toEqual({
      city: "Anderson",
      country: "US",
      latitude: 34.51,
      longitude: -82.65,
      name: "Matthew Martin",
      rootUrl: "https://www.matthewmartinmakes.com",
      slug: "matthew-martin",
    });
  });

  it("keeps Magnus as the seed names it", async () => {
    expect((await makersBySlug()).get("magnus")).toMatchObject({
      name: "Magnus",
      rootUrl: "https://magnusfidgets.com",
    });
  });

  it("pins two makers in the same city to the same spot", async () => {
    const makers = await makersBySlug();
    const [maxmadco, melrose] = ["maxmadco", "melrose-machine-works"].map(
      (slug) => makers.get(slug),
    );
    expect(maxmadco?.city).toBe("San Francisco");
    expect([maxmadco?.latitude, maxmadco?.longitude]).toEqual([
      melrose?.latitude,
      melrose?.longitude,
    ]);
  });

  it("leaves makers without an HTTPS website with none", async () => {
    const makers = await makersBySlug();
    expect(makers.get("that-dutch-pen-guy")?.rootUrl).toBeNull();
    expect(makers.get("maxmadco")?.rootUrl).toBeNull();
  });

  it("changes nothing on a second run", async () => {
    const before = await makersBySlug();
    await seedCatalog(db);
    const after = await makersBySlug();
    expect(after).toEqual(before);
    expect(warnings).toEqual([]);
  }, 60_000);
});
