import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Database } from "@package/database";
import { schema } from "@package/database";
import { createLogger } from "@package/logger";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Geocode } from "../../geocoding.js";
import { createDbServices } from "../index.js";

/** A complete street address in Hamilton, Ontario. */
const hamilton = {
  city: "Hamilton",
  countryCode: "CA",
  postalCode: "L8P 4R5",
  region: "Ontario",
  street: "1 James St N",
} as const;

/** The pin the fake geocoder returns for a street hit. */
const hamiltonPin = {
  displayName: "1 James Street North, Hamilton, Ontario, Canada",
  latitude: 43.25672,
  longitude: -79.86913,
  precision: "street" as const,
};

describe("maker location persistence", () => {
  const client = new PGlite();
  const db = drizzle({ client, relations: schema.relations });
  const geocode = vi.fn<Geocode>();
  const service = createDbServices(
    db as unknown as Database,
    createLogger({ app: "api", environment: "test" }),
    undefined,
    geocode,
  ).catalog;
  const actor = { clerkId: "maker-admin", role: "admin" } as const;

  beforeAll(async () => {
    await migrate(drizzle({ client }), {
      migrationsFolder: fileURLToPath(
        new URL("../../../../database/drizzle", import.meta.url),
      ),
    });
  }, 30_000);

  afterAll(async () => {
    await client.close();
  });

  /**
   * Reads a maker's stored location columns.
   *
   * @param id - Maker ID.
   * @returns The stored row.
   */
  async function stored(id: number) {
    const [row] = await db
      .select({
        city: schema.maker.addressCity,
        countryCode: schema.maker.addressCountryCode,
        latitude: schema.maker.latitude,
        longitude: schema.maker.longitude,
        name: schema.maker.name,
        street: schema.maker.addressStreet,
      })
      .from(schema.maker)
      .where(eq(schema.maker.id, id));
    return row;
  }

  /**
   * Creates a maker at the Hamilton address.
   *
   * @param name - Maker name.
   * @returns The saved maker.
   */
  async function createLocated(name: string) {
    geocode.mockResolvedValueOnce(hamiltonPin);
    return await service.createMaker({
      actor,
      address: hamilton,
      locale: "es-MX",
      name,
      rootUrl: null,
    });
  }

  it("stores the exact pin and returns rounded public coordinates", async () => {
    geocode.mockClear();
    const maker = await createLocated("Located Works");

    expect(geocode).toHaveBeenCalledWith(hamilton, "es-MX");
    expect(maker.pin).toEqual(hamiltonPin);
    expect(maker.location).toEqual({
      ...hamilton,
      latitude: 43.25672,
      longitude: -79.86913,
    });
    expect(await stored(maker.id)).toMatchObject({
      latitude: 43.25672,
      longitude: -79.86913,
    });
    const [listed] = (await service.listPublicMakers()).filter(
      ({ id }) => id === maker.id,
    );
    expect(listed?.location).toMatchObject({
      latitude: 43.26,
      longitude: -79.87,
    });
  });

  it("does not look up an unchanged address", async () => {
    const maker = await createLocated("Unchanged Works");
    geocode.mockClear();

    const saved = await service.updateMaker({
      actor,
      address: hamilton,
      description: null,
      makerId: maker.id,
      name: "Unchanged Works Renamed",
      rootUrl: null,
    });

    expect(geocode).not.toHaveBeenCalled();
    expect(saved.pin).toBeNull();
    expect(await stored(maker.id)).toMatchObject({
      latitude: 43.25672,
      name: "Unchanged Works Renamed",
    });
  });

  it("leaves the maker unchanged when the address is not found", async () => {
    const maker = await createLocated("Lost Works");
    geocode.mockResolvedValueOnce(null);

    await expect(
      service.updateMaker({
        actor,
        address: { ...hamilton, city: "Nowhere", street: null },
        description: null,
        makerId: maker.id,
        name: "Lost Works Renamed",
        rootUrl: null,
      }),
    ).rejects.toThrow("web.admin.makers.locationNotFound");
    expect(await stored(maker.id)).toMatchObject({
      city: "Hamilton",
      name: "Lost Works",
    });
  });

  it("rejects an address with no city or postal code before looking it up", async () => {
    geocode.mockClear();
    await expect(
      service.createMaker({
        actor,
        address: { ...hamilton, city: null, postalCode: null },
        name: "Partial Works",
        rootUrl: null,
      }),
    ).rejects.toThrow("web.admin.makers.locationIncomplete");
    expect(geocode).not.toHaveBeenCalled();
  });

  it("removes the pin when the address is cleared", async () => {
    const maker = await createLocated("Cleared Works");
    geocode.mockClear();

    const saved = await service.updateMaker({
      actor,
      address: {
        city: null,
        countryCode: null,
        postalCode: null,
        region: null,
        street: null,
      },
      description: null,
      makerId: maker.id,
      name: "Cleared Works",
      rootUrl: null,
    });

    expect(geocode).not.toHaveBeenCalled();
    expect(saved.location).toBeNull();
    expect(await stored(maker.id)).toMatchObject({
      countryCode: null,
      latitude: null,
      street: null,
    });
  });

  it("refuses to overwrite an address another save changed during the lookup", async () => {
    const maker = await createLocated("Raced Works");
    geocode.mockImplementationOnce(async () => {
      await db
        .update(schema.maker)
        .set({ addressStreet: "2 King St W" })
        .where(eq(schema.maker.id, maker.id));
      return hamiltonPin;
    });

    await expect(
      service.updateMaker({
        actor,
        address: { ...hamilton, street: "3 Main St E" },
        description: null,
        makerId: maker.id,
        name: "Raced Works",
        rootUrl: null,
      }),
    ).rejects.toThrow("web.admin.makers.locationConflict");
    expect((await stored(maker.id))?.street).toBe("2 King St W");
  });

  it("never gives a maker the map page's slug", async () => {
    const maker = await service.createMaker({
      actor,
      name: "Map",
      rootUrl: null,
    });
    expect(maker.slug).toBe("map-2");
  });
});
