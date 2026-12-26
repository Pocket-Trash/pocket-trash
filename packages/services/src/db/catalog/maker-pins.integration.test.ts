import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Database } from "@package/database";
import { schema } from "@package/database";
import { createLogger } from "@package/logger";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbServices } from "../index.js";

describe("public maker pins", () => {
  const client = new PGlite();
  const db = drizzle({ client, relations: schema.relations });
  const service = createDbServices(
    db as unknown as Database,
    createLogger({ app: "api", environment: "test" }),
  ).catalog;

  beforeAll(async () => {
    await migrate(drizzle({ client }), {
      migrationsFolder: fileURLToPath(
        new URL("../../../../database/drizzle", import.meta.url),
      ),
    });
    const [pen, slider, plate] = await db
      .insert(schema.productType)
      .values([
        { name: "Test Pen", slug: "test-pen" },
        { name: "Test Slider", slug: "test-slider" },
        { isPartOrAccessory: true, name: "Test Plate", slug: "test-plate" },
      ])
      .returning({ id: schema.productType.id });
    const [hamilton, quiet] = await db
      .insert(schema.maker)
      .values([
        {
          addressCity: "Hamilton",
          addressCountryCode: "CA",
          addressRegion: "Ontario",
          addressStreet: "1 James St N",
          latitude: 43.25672,
          longitude: -79.86913,
          name: "Hamilton Works",
          rootUrl: null,
          slug: "hamilton-works",
        },
        {
          addressCountryCode: "NZ",
          addressPostalCode: "3116",
          latitude: -37.6412,
          longitude: 176.1853,
          name: "Quiet Maker",
          rootUrl: null,
          slug: "quiet-maker",
        },
        { name: "Nowhere Co", rootUrl: null, slug: "nowhere-co" },
      ])
      .returning({ id: schema.maker.id });
    if (!pen || !slider || !plate || !hamilton || !quiet)
      throw new Error("Fixture rows are missing.");
    /**
     * Builds an approved public product row.
     *
     * @param name - Product name.
     * @param productTypeId - Product type id.
     * @param extra - Column overrides.
     * @returns The insert values.
     */
    const product = (
      name: string,
      productTypeId: number,
      extra: Partial<typeof schema.product.$inferInsert> = {},
    ) => ({
      approvalStatus: "approved" as const,
      makerId: hamilton.id,
      name,
      productTypeId,
      slug: name.toLowerCase().replaceAll(" ", "-"),
      ...extra,
    });
    await db.insert(schema.product).values([
      product("Slider One", slider.id),
      product("Pen One", pen.id),
      product("Pen Two", pen.id),
      // Parts and accessories, unapproved and private products don't count.
      product("Plate", plate.id),
      product("Pending Pen", pen.id, { approvalStatus: "pending" }),
      product("Hidden Slider", slider.id, {
        isPrivate: true,
        privateReason: "Test",
        privatedAt: new Date(),
      }),
    ]);
  }, 30_000);

  afterAll(async () => {
    await client.close();
  });

  it("lists located makers with rounded coordinates and top-level types", async () => {
    expect(await service.listPublicMakerPins()).toEqual([
      {
        city: "Hamilton",
        countryCode: "CA",
        id: expect.any(Number),
        latitude: 43.26,
        longitude: -79.87,
        name: "Hamilton Works",
        productTypes: ["test-pen", "test-slider"],
        region: "Ontario",
        slug: "hamilton-works",
      },
      {
        city: null,
        countryCode: "NZ",
        id: expect.any(Number),
        latitude: -37.64,
        longitude: 176.19,
        name: "Quiet Maker",
        productTypes: [],
        region: null,
        slug: "quiet-maker",
      },
    ]);
  });
});
