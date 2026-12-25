import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { findSeedMakerId, seedCatalog } from "../scripts/seed.js";
import type { Database } from "../src/client.js";
import * as schema from "../src/schema/index.js";
import { maker } from "../src/schema/index.js";

/** An admin-entered location the seed must keep. */
const adminLocation = {
  addressCity: "Raleigh",
  addressCountryCode: "US",
  addressPostalCode: "27601",
  addressRegion: "North Carolina",
  addressStreet: "1 Admin Street",
  latitude: 35.78,
  longitude: -78.64,
};

describe("maker location seed", () => {
  const client = new PGlite();
  const db = drizzle({
    client,
    relations: schema.relations,
  }) as unknown as Database;
  const warnings: unknown[][] = [];
  let magnusId = 0;

  beforeAll(async () => {
    const folder = fileURLToPath(new URL("../drizzle", import.meta.url));
    await migratePglite(drizzle({ client }), { migrationsFolder: folder });
    vi.spyOn(console, "warn").mockImplementation((...args) => {
      warnings.push(args);
    });
    const [magnus] = await db
      .insert(maker)
      .values([
        // Renamed through the alias.
        {
          name: "Magnus Fidgets",
          rootUrl: "https://magnusfidgets.com",
          slug: "magnus-fidgets",
        },
        // Matched by website, ignoring scheme, `www.` and the trailing slash.
        { name: "AUTMOG Co", rootUrl: "http://autmog.com/", slug: "autmog-co" },
        // Matched by name, ignoring case.
        { name: "inventery", rootUrl: null, slug: "inventery-old" },
        // Matched by slug, with a location an admin entered.
        {
          ...adminLocation,
          name: "Novel Carry Shop",
          rootUrl: null,
          slug: "novel-carry",
        },
        // Slug and name point at different rows.
        { name: "Clean EDC", rootUrl: null, slug: "clean-edc-shop" },
        { name: "Someone Else", rootUrl: null, slug: "clean-edc" },
      ])
      .returning({ id: maker.id });
    magnusId = magnus?.id ?? 0;
    await seedCatalog(db);
  }, 30_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await client.close();
  });

  /**
   * Reads every maker with its location, ordered by ID.
   *
   * @returns Stored makers.
   */
  function loadMakers() {
    return db
      .select({
        city: maker.addressCity,
        countryCode: maker.addressCountryCode,
        id: maker.id,
        latitude: maker.latitude,
        longitude: maker.longitude,
        name: maker.name,
        postalCode: maker.addressPostalCode,
        region: maker.addressRegion,
        rootUrl: maker.rootUrl,
        slug: maker.slug,
        street: maker.addressStreet,
      })
      .from(maker)
      .orderBy(asc(maker.id));
  }

  /**
   * Finds one stored maker by slug.
   *
   * @param rows - Stored makers.
   * @param slug - Maker slug.
   * @returns The maker.
   * @throws When no maker has the slug.
   */
  function bySlug(rows: Awaited<ReturnType<typeof loadMakers>>, slug: string) {
    const row = rows.find((candidate) => candidate.slug === slug);
    if (!row) throw new Error(`Maker ${slug} is missing.`);
    return row;
  }

  it("renames Magnus in place and gives it a location", async () => {
    const rows = await loadMakers();
    expect(rows.some(({ slug }) => slug === "magnus-fidgets")).toBe(false);
    expect(bySlug(rows, "magnus")).toMatchObject({
      city: "Mount Maunganui",
      countryCode: "NZ",
      id: magnusId,
      latitude: -37.64,
      longitude: 176.18,
      name: "Magnus",
      region: "Bay of Plenty",
      rootUrl: "https://magnusfidgets.com",
      street: null,
    });
  });

  it("locates makers matched by website and name, keeping their name and website", async () => {
    const rows = await loadMakers();
    expect(bySlug(rows, "autmog-co")).toMatchObject({
      city: "Vancouver",
      countryCode: "CA",
      name: "AUTMOG Co",
      rootUrl: "http://autmog.com/",
    });
    expect(bySlug(rows, "inventery-old")).toMatchObject({
      city: "Los Angeles",
      countryCode: "US",
      name: "inventery",
    });
    expect(rows.some(({ slug }) => slug === "autmog")).toBe(false);
    expect(rows.some(({ slug }) => slug === "inventery")).toBe(false);
  });

  it("keeps a location an admin entered", async () => {
    expect(bySlug(await loadMakers(), "novel-carry")).toMatchObject({
      city: "Raleigh",
      latitude: 35.78,
      longitude: -78.64,
      name: "Novel Carry Shop",
      postalCode: "27601",
      street: "1 Admin Street",
    });
  });

  it("skips a maker whose keys match different rows", async () => {
    const rows = await loadMakers();
    expect(warnings).toEqual([
      ["SKIP maker clean-edc: its keys match different makers."],
    ]);
    expect(bySlug(rows, "clean-edc")).toMatchObject({
      countryCode: null,
      name: "Someone Else",
    });
    expect(bySlug(rows, "clean-edc-shop").name).toBe("Clean EDC");
  });

  it("inserts the remaining makers, with no location where none is published", async () => {
    const rows = await loadMakers();
    for (const slug of ["kap-edc", "fidgetboy", "full-throttle-originals"])
      expect(bySlug(rows, slug)).toMatchObject({
        city: null,
        countryCode: null,
        latitude: null,
      });
    expect(bySlug(rows, "pocket-trash-fixtures").city).toBe("Fixture Falls");
  });

  it("finds a seed maker an admin renamed", async () => {
    const rows = await loadMakers();
    const kap = bySlug(rows, "kap-edc");
    await db
      .update(maker)
      .set({ name: "Kap EDC Co" })
      .where(eq(maker.id, kap.id));

    await seedCatalog(db);

    expect(await findSeedMakerId(db, "kap-edc")).toBe(kap.id);
    expect(await findSeedMakerId(db, "magnus")).toBe(magnusId);
    expect(bySlug(await loadMakers(), "kap-edc").name).toBe("Kap EDC Co");
  });

  it("changes nothing on a rerun", async () => {
    const before = await loadMakers();
    await seedCatalog(db);
    expect(await loadMakers()).toEqual(before);
  });
});
