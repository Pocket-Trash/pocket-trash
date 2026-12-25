import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Database } from "@package/database";
import { schema } from "@package/database";
import { createLogger } from "@package/logger";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Geocode } from "../../geocoding.js";
import { createDbServices } from "../index.js";

/** A Vancouver address; the fake geocoder pins its city. */
const vancouver = {
  city: "Vancouver",
  countryCode: "CA",
  postalCode: null,
  region: "British Columbia",
  street: null,
};

describe("maker phone persistence", () => {
  const client = new PGlite();
  const db = drizzle({ client, relations: schema.relations });
  const geocode = vi.fn<Geocode>(async () => ({
    displayName: "Vancouver, British Columbia, Canada",
    latitude: 49.26,
    longitude: -123.11,
    precision: "city",
  }));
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

  it("fills in the country from the address and returns both forms", async () => {
    const created = await service.createMaker({
      actor,
      address: vancouver,
      name: "Phoned Works",
      phone: "604 555 0142",
      rootUrl: null,
    });
    const phone = { display: "+1 604 555 0142", e164: "+16045550142" };
    expect(created.phone).toEqual(phone);

    const detail = await service.getPublicMakerDetail(created.slug);
    expect(detail?.phone).toEqual(phone);
    const listed = await service.listPublicMakers();
    expect(listed.find(({ id }) => id === created.id)?.phone).toEqual(phone);
  });

  it("keeps the phone when omitted and clears it with null", async () => {
    const created = await service.createMaker({
      actor,
      name: "Cleared Works",
      phone: "+44 20 7946 0958",
      rootUrl: null,
    });
    const update = {
      actor,
      description: null,
      makerId: created.id,
      name: "Cleared Works",
      rootUrl: null,
    };
    expect((await service.updateMaker(update)).phone?.e164).toBe(
      "+442079460958",
    );
    expect((await service.updateMaker({ ...update, phone: null })).phone).toBe(
      null,
    );
  });

  it("needs a country code when the maker has no country", async () => {
    await expect(
      service.createMaker({
        actor,
        name: "Unplaced Works",
        phone: "604 555 0142",
        rootUrl: null,
      }),
    ).rejects.toThrow("web.admin.makers.phoneNeedsCountry");
  });
});
