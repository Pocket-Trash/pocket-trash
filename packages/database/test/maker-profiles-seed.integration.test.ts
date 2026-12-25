import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  type SeedMakerProfile,
  seedCatalog,
  seedMakerProfiles,
  seedMakers,
  seedOwnerClerkId,
} from "../scripts/seed.js";
import { machinedpensMakers } from "../scripts/seed-data/machinedpens-makers.js";
import { makerProfiles } from "../scripts/seed-data/maker-profiles.js";
import type { Database } from "../src/client.js";
import * as schema from "../src/schema/index.js";
import { maker, makerImage, makerLink } from "../src/schema/index.js";

/** Two distinct one-pixel PNGs, standing in for the cached logos. */
const pngs = [
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZCwAAAABJRU5ErkJggg==",
].map((value) => Buffer.from(value, "base64"));

/**
 * Describes one cached logo for a fixture PNG.
 *
 * @param slug - Maker slug.
 * @param theme - Logo theme.
 * @param bytes - Logo bytes.
 * @returns A seed logo source.
 */
function logo(slug: string, theme: "dark" | "light", bytes: Buffer) {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return {
    cacheObjectPath: `imports/maker-logos/${slug}-${theme}-${sha256}.png`,
    contentType: "image/png" as const,
    fileName: `${slug}-${theme}.png`,
    height: 64,
    sha256,
    size: bytes.byteLength,
    width: 180,
  };
}

describe("maker profile seed", () => {
  const client = new PGlite();
  const db = drizzle({
    client,
    relations: schema.relations,
  }) as unknown as Database;
  const config = {
    accessKey: "key",
    cdnBaseUrl: "https://cdn.example.test",
    endpoint: "https://storage.example.test",
    imageFolderPrefix: "images/dev",
    resourceFolderPrefix: "resources/dev",
    zoneName: "zone",
  };
  const profiles: SeedMakerProfile[] = [
    {
      links: [
        { kind: "website", label: null, url: "https://store.autmog.com" },
        { kind: "instagram", label: null, url: "https://instagram.com/autmog" },
      ],
      logo: {
        dark: logo("autmog", "dark", pngs[1] as Buffer),
        light: logo("autmog", "light", pngs[0] as Buffer),
      },
      phone: "+16048650398",
      slug: "autmog",
    },
  ];
  const uploads: string[] = [];
  let makerId = 0;

  beforeAll(async () => {
    const folder = fileURLToPath(new URL("../drizzle", import.meta.url));
    await migratePglite(drizzle({ client }), { migrationsFolder: folder });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await seedCatalog(db);
    const [row] = await db
      .select({ id: maker.id })
      .from(maker)
      .where(eq(maker.slug, "autmog"));
    makerId = Number(row?.id);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (request, init) => {
      const url = String(request);
      if (init?.method === "PUT") {
        uploads.push(url);
        return new Response(null, { status: 201 });
      }
      // The cache read: serve the fixture whose SHA-256 the path names.
      const bytes = pngs.find((value) =>
        url.includes(createHash("sha256").update(value).digest("hex")),
      );
      return bytes
        ? new Response(new Uint8Array(bytes).buffer, { status: 200 })
        : new Response(null, { status: 404 });
    });
  }, 60_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await client.close();
  });

  /**
   * Reads the maker's phone, links and logos.
   *
   * @returns The seeded profile fields.
   */
  async function profile() {
    const [row] = await db
      .select({ phone: maker.phone })
      .from(maker)
      .where(eq(maker.id, makerId));
    const links = await db
      .select({ kind: makerLink.kind, url: makerLink.url })
      .from(makerLink)
      .where(eq(makerLink.makerId, makerId))
      .orderBy(asc(makerLink.position));
    const logos = await db
      .select({
        deleted: makerImage.deletedAt,
        height: makerImage.height,
        kind: makerImage.kind,
        objectPath: makerImage.objectPath,
        uploadedByClerkId: makerImage.uploadedByClerkId,
        width: makerImage.width,
      })
      .from(makerImage)
      .where(eq(makerImage.makerId, makerId))
      .orderBy(asc(makerImage.id));
    return { links, logos, phone: row?.phone };
  }

  it("writes a maker's phone, links and logos", async () => {
    await seedMakerProfiles(db, config, profiles);

    const seeded = await profile();
    expect(seeded.phone).toBe("+16048650398");
    expect(seeded.links).toEqual([
      { kind: "website", url: "https://store.autmog.com" },
      { kind: "instagram", url: "https://instagram.com/autmog" },
    ]);
    expect(seeded.logos).toEqual(
      ["logo_light", "logo_dark"].map((kind) =>
        expect.objectContaining({
          deleted: null,
          height: 64,
          kind,
          uploadedByClerkId: seedOwnerClerkId,
          width: 180,
        }),
      ),
    );
    expect(
      seeded.logos.every(({ objectPath }) =>
        objectPath.startsWith(`images/dev/makers/${makerId}/`),
      ),
    ).toBe(true);
    expect(uploads).toHaveLength(2);
  });

  it("keeps an admin's edits on a rerun", async () => {
    await seedMakerProfiles(db, config, profiles);
    await db
      .update(maker)
      .set({ phone: "+16045550100" })
      .where(eq(maker.id, makerId));
    await db.delete(makerLink).where(eq(makerLink.makerId, makerId));
    await db.insert(makerLink).values({
      kind: "website",
      makerId,
      position: 0,
      url: "https://autmog.example",
    });
    await db
      .update(makerImage)
      .set({ deletedAt: new Date(), deletedByRole: "admin" })
      .where(eq(makerImage.kind, "logo_dark"));
    uploads.length = 0;

    await seedMakerProfiles(db, config, profiles);

    const rerun = await profile();
    expect(rerun.phone).toBe("+16045550100");
    expect(rerun.links).toEqual([
      { kind: "website", url: "https://autmog.example" },
    ]);
    expect(rerun.logos.map(({ deleted, kind }) => [kind, !deleted])).toEqual([
      ["logo_light", true],
      ["logo_dark", false],
    ]);
    expect(uploads).toHaveLength(0);
  });

  it("moves logos copied from development into the preview namespace", async () => {
    await seedMakerProfiles(db, config, profiles);
    uploads.length = 0;

    await seedMakerProfiles(
      db,
      { ...config, imageFolderPrefix: "images/preview/pr-42" },
      profiles,
    );

    const moved = await profile();
    const light = moved.logos.find(({ kind }) => kind === "logo_light");
    expect(light?.objectPath).toMatch(
      new RegExp(`^images/preview/makers/${makerId}/`),
    );
    expect(light?.uploadedByClerkId).toBe(seedOwnerClerkId);
    // The shared preview object already exists, so nothing is uploaded.
    expect(uploads).toHaveLength(0);
  });

  it("skips a maker whose keys match different rows", async () => {
    // An admin moved Q3D's website, and a second row now holds the old one.
    await db
      .update(maker)
      .set({ rootUrl: "https://q3d.example" })
      .where(eq(maker.slug, "q3d"));
    await db.insert(maker).values({
      name: "Shop Q3D",
      rootUrl: "https://www.shopq3d.com",
      slug: "shop-q3d",
    });

    await seedMakerProfiles(db, config, [
      { links: [], phone: "+16045550111", slug: "q3d" },
    ]);

    const [q3d] = await db
      .select({ phone: maker.phone })
      .from(maker)
      .where(eq(maker.slug, "q3d"));
    expect(q3d?.phone).toBeNull();
  });

  it("names a seed maker in every approved profile", () => {
    const slugs = new Set(
      [...seedMakers, ...machinedpensMakers].map(({ slug }) => slug),
    );
    for (const value of makerProfiles) {
      expect(slugs.has(value.slug), value.slug).toBe(true);
      expect(value.phone ?? "+10000000", value.slug).toMatch(
        /^\+[1-9][0-9]{6,14}$/,
      );
      for (const { url } of value.links) expect(url).toMatch(/^https:\/\//);
    }
  });
});
