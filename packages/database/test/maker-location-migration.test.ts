import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

describe("maker location checks", () => {
  const database = new PGlite();
  let sequence = 0;

  beforeAll(async () => {
    await migrate(drizzle({ client: database }), {
      migrationsFolder: fileURLToPath(new URL("../drizzle/", import.meta.url)),
    });
  }, 60_000);

  afterAll(async () => {
    await database.close();
  });

  /**
   * Inserts one maker with the given location columns.
   *
   * @param columns - Column names and SQL literal values to add to the row.
   * @returns Completion after the insert.
   * @rejects When a database check rejects the row.
   */
  async function insertMaker(columns: Record<string, string>) {
    sequence += 1;
    const values = {
      name: `'Maker ${sequence}'`,
      slug: `'maker-${sequence}'`,
      ...columns,
    };
    await database.exec(
      `INSERT INTO makers (${Object.keys(values).join(", ")}) VALUES (${Object.values(values).join(", ")})`,
    );
  }

  it("accepts a maker with no location", async () => {
    await expect(insertMaker({})).resolves.toBeUndefined();
  });

  it.each([
    ["a city", { address_city: "'Vancouver'" }],
    ["a postal code", { address_postal_code: "'V6B 1A1'" }],
    [
      "every field",
      {
        address_city: "'Vancouver'",
        address_postal_code: "'V6B 1A1'",
        address_region: "'British Columbia'",
        address_street: "'1 Main St'",
      },
    ],
  ])("accepts a country with %s and coordinates", async (_, address) => {
    await expect(
      insertMaker({
        ...address,
        address_country_code: "'CA'",
        latitude: "49.28",
        longitude: "-123.12",
      }),
    ).resolves.toBeUndefined();
  });

  it("rejects an address without a country (makers_address_valid)", async () => {
    await expect(insertMaker({ address_city: "'Vancouver'" })).rejects.toThrow(
      /makers_address_valid/,
    );
  });

  it.each([
    ["no city or postal code", { address_region: "'British Columbia'" }],
    [
      "a lowercase country code",
      { address_city: "'Vancouver'", address_country_code: "'ca'" },
    ],
    ["untrimmed text", { address_city: "' Vancouver'" }],
    ["empty text", { address_city: "'Vancouver'", address_street: "''" }],
    ["text over 200 characters", { address_city: `'${"a".repeat(201)}'` }],
  ])(
    "rejects a located maker with %s (makers_address_valid)",
    async (_, address) => {
      await expect(
        insertMaker({
          address_country_code: "'CA'",
          latitude: "49.28",
          longitude: "-123.12",
          ...address,
        }),
      ).rejects.toThrow(/makers_address_valid/);
    },
  );

  it("rejects out-of-range coordinates (makers_coordinates_valid)", async () => {
    await expect(
      insertMaker({
        address_city: "'Vancouver'",
        address_country_code: "'CA'",
        latitude: "91",
        longitude: "-123.12",
      }),
    ).rejects.toThrow(/makers_coordinates_valid/);
  });

  it.each([
    ["coordinates without an address", { latitude: "1", longitude: "1" }],
    [
      "an address without coordinates",
      { address_city: "'Vancouver'", address_country_code: "'CA'" },
    ],
    [
      "one coordinate",
      {
        address_city: "'Vancouver'",
        address_country_code: "'CA'",
        latitude: "49.28",
      },
    ],
  ])("rejects %s (makers_location_consistent)", async (_, columns) => {
    await expect(insertMaker(columns)).rejects.toThrow(
      /makers_location_consistent/,
    );
  });

  it("reserves the map slug (makers_slug_valid)", async () => {
    await expect(insertMaker({ slug: "'map'" })).rejects.toThrow(
      /makers_slug_valid/,
    );
  });
});
