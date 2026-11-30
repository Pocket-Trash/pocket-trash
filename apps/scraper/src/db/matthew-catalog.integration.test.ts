import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { type Database, schema } from "@package/database";
import { createNoopLogger } from "@package/logger";
import { createInMemoryQueueAdapter } from "@package/queue";
import type { ImagesService } from "@package/services";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it, vi } from "vitest";
import { normalizeMatthewPage } from "../matthew-martin/normalize.js";
import type { MatthewItem } from "../matthew-martin/source-observation.js";
import { runQueueProcessor } from "../queue/processor.js";
import { createScraperQueues } from "../queue/queues.js";
import { syncCanonicalCatalogImage } from "./catalog-images.js";
import { syncCanonicalMatthewPen } from "./matthew-catalog.js";

describe("Matthew family catalog synchronization", () => {
  it("appends independent appearances idempotently and preserves authored metadata and sold observations", async () => {
    const { client, db } = await database();
    try {
      const item = observation();
      const first = await syncCanonicalMatthewPen(db, item);
      expect(first).toMatchObject({
        created: true,
        imageCandidates: [{ sourceImageId: "photo" }],
      });
      expect(await syncCanonicalMatthewPen(db, item)).toMatchObject({
        created: false,
        updated: false,
        productId: first.productId,
        listingId: first.listingId,
      });
      const productId = first.productId!;
      await db
        .update(schema.product)
        .set({
          description: "Human-reviewed family",
          isPrivate: true,
          approvalStatus: "approved",
        })
        .where(eq(schema.product.id, productId));
      await db
        .update(schema.productDetailFountainPen)
        .set({
          postable: false,
          ownerReplaceableNib: true,
          hasClip: false,
          hasInkWindow: true,
          cartridgeConverterLength: "short",
        })
        .where(eq(schema.productDetailFountainPen.id, productId));
      await syncCanonicalMatthewPen(db, {
        ...item,
        sourceId: "sold-354",
        productUrl: "https://www.matthewmartinmakes.com/shop/p/og1-354",
        colors: ["purple"],
        materials: ["zirconium"],
        finishes: ["flamed"],
        images: [],
      });
      await syncCanonicalMatthewPen(db, {
        ...item,
        materials: [],
        finishes: [],
        colors: [],
        patterns: [],
        images: [],
      });
      const [family] = await db.select().from(schema.product);
      expect(family).toMatchObject({
        name: "OG1",
        slug: "og1",
        description: "Human-reviewed family",
        isPrivate: true,
        approvalStatus: "approved",
      });
      expect(
        await db.select().from(schema.productDetailFountainPen),
      ).toMatchObject([
        {
          postable: false,
          ownerReplaceableNib: true,
          hasClip: false,
          hasInkWindow: true,
          cartridgeConverterLength: "short",
        },
      ]);
      expect(await db.select().from(schema.productMaterial)).toHaveLength(2);
      expect(await db.select().from(schema.finishOption)).toHaveLength(6); // Two finishes, two colors, two patterns, all independent.
      expect(await db.select().from(schema.catalogSourceListing)).toHaveLength(
        2,
      );
      expect(await db.select().from(schema.productLink)).toHaveLength(2);
      expect(
        await db.select().from(schema.fountainPenFillingMechanismAssignment),
      ).toHaveLength(1);
      expect(await db.select().from(schema.product)).toHaveLength(1);
    } finally {
      await client.close();
    }
  }, 60_000);

  it("keeps archive verification provenance and rolls back cross-family source identity conflicts", async () => {
    const { client, db } = await database();
    try {
      const item = observation();
      const archiveUrl = `https://web.archive.org/web/20240101000000/${item.productUrl}`;
      await syncCanonicalMatthewPen(db, {
        ...item,
        verification: "archived",
        archiveUrl,
      });
      await syncCanonicalMatthewPen(db, item);
      expect(await db.select().from(schema.catalogSourceListing)).toMatchObject(
        [{ listingUrl: archiveUrl }, { listingUrl: item.productUrl }],
      );
      await expect(
        syncCanonicalMatthewPen(db, { ...item, family: "og2" }),
      ).rejects.toThrow("another family");
      expect(await db.select().from(schema.product)).toHaveLength(1);
      const result = await syncCanonicalMatthewPen(db, {
        ...item,
        materials: ["damascus"],
        unmappedTerms: ["Damtanium"],
      });
      expect(result.unmappedTerms).toEqual(["Damtanium", "damascus"]);
      expect(await db.select().from(schema.material)).toHaveLength(1);
    } finally {
      await client.close();
    }
  }, 60_000);

  it("performs no catalog writes in dry runs, including new families and images", async () => {
    const { client, db } = await database();
    try {
      expect(
        await syncCanonicalMatthewPen(db, observation(), { dryRun: true }),
      ).toMatchObject({
        dryRun: true,
        created: true,
        productId: null,
        imageCandidates: [],
      });
      expect(await db.select().from(schema.product)).toEqual([]);
      expect(await db.select().from(schema.maker)).toEqual([]);
      expect(await db.select().from(schema.material)).toEqual([]);
      expect(await db.select().from(schema.catalogSourceListing)).toEqual([]);
    } finally {
      await client.close();
    }
  }, 60_000);

  it.each([false, true])(
    "processes portable item/image jobs through shared services with dryRun=%s",
    async (dryRun) => {
      const { client, db } = await database();
      const queues = createScraperQueues(
        "redis://unused",
        createInMemoryQueueAdapter(),
      );
      const uploadRemoteImage = vi.fn(async () => ({
        filePath: "/products/photo.png",
        url: "https://cdn.example/photo.png",
        contentType: "image/png",
        sha256: "c".repeat(64),
        size: 100,
      }));
      const images = { uploadRemoteImage } as unknown as ImagesService;
      try {
        await queues.items.enqueue({
          id: "observation",
          name: "matthew.fountainPen",
          payload: {
            source: "matthew-martin",
            type: "matthew.fountainPen",
            item: observation(),
          },
        });
        const result = await runQueueProcessor({
          batchSize: { items: 1, images: 5 },
          concurrency: 1,
          db,
          dryRun,
          imageFolderPrefix: "test",
          imageStorage: images,
          matthewImageStorage: images,
          queues,
          logger: createNoopLogger(),
        });
        expect(result.items).toMatchObject({ completed: 1, failed: 0 });
        expect(result.images).toMatchObject({
          completed: dryRun ? 0 : 1,
          failed: 0,
        });
        expect(uploadRemoteImage).toHaveBeenCalledTimes(dryRun ? 0 : 1);
        expect(await db.select().from(schema.product)).toHaveLength(
          dryRun ? 0 : 1,
        );
        expect(await db.select().from(schema.productImage)).toHaveLength(
          dryRun ? 0 : 1,
        );
      } finally {
        await queues.close();
        await client.close();
      }
    },
    60_000,
  );

  it("appends images after the authored cover and reuses identical bytes across listing images", async () => {
    const { client, db } = await database();
    try {
      const result = await syncCanonicalMatthewPen(db, observation());
      const productId = result.productId!;
      const listingId = result.listingId!;
      const uploaded = {
        contentType: "image/png",
        fileName: "photo.png",
        objectPath: "products/photo.png",
        position: 0,
        sha256: "b".repeat(64),
        size: 100,
        sourceImageId: "photo",
        sourceUrl: observation().images[0]!.sourceUrl,
        url: "https://cdn.example/photo.png",
      };
      await db.insert(schema.productImage).values({
        productId,
        position: 0,
        contentType: "image/png",
        fileName: "cover.png",
        objectPath: "products/cover.png",
        sha256: "a".repeat(64),
        size: 100,
        url: "https://cdn.example/cover.png",
        storageOwned: false,
      });
      expect(
        await syncCanonicalCatalogImage(db, {
          productId,
          listingId,
          uploaded,
          append: true,
        }),
      ).toMatchObject({ changed: true });
      expect(
        await syncCanonicalCatalogImage(db, {
          productId,
          listingId,
          uploaded,
          append: true,
        }),
      ).toMatchObject({ changed: false });
      await syncCanonicalCatalogImage(db, {
        productId,
        listingId,
        uploaded: { ...uploaded, sourceImageId: "duplicate-source-photo" },
        append: true,
      });
      expect(await db.select().from(schema.productImage)).toMatchObject([
        { fileName: "cover.png", position: 0 },
        { fileName: "photo.png", position: 1 },
      ]);
      expect(await db.select().from(schema.catalogSourceImage)).toHaveLength(1);
      await syncCanonicalCatalogImage(db, {
        productId,
        listingId,
        uploaded: {
          ...uploaded,
          sourceImageId: "second-photo",
          sourceUrl: "https://images.squarespace-cdn.com/second.png",
          sha256: "d".repeat(64),
          fileName: "second.png",
          objectPath: "products/second.png",
          url: "https://cdn.example/second.png",
        },
        append: true,
      });
      const beforeConvergence = await db
        .select()
        .from(schema.catalogSourceImage);
      await expect(
        syncCanonicalCatalogImage(db, {
          productId,
          listingId,
          uploaded: { ...uploaded, sourceImageId: "second-photo" },
          append: true,
        }),
      ).resolves.toMatchObject({ changed: false });
      expect(await db.select().from(schema.catalogSourceImage)).toEqual(
        beforeConvergence,
      );
      expect(await db.select().from(schema.productImage)).toHaveLength(3);

      expect(
        (await syncCanonicalMatthewPen(db, observation())).imageCandidates,
      ).toEqual([]);
      expect(
        (
          await syncCanonicalMatthewPen(db, {
            ...observation(),
            images: observation().images.map((image) => ({
              ...image,
              sourceImageId: "duplicate-source-photo",
            })),
          })
        ).imageCandidates,
      ).toEqual([]);

      await expect(
        syncCanonicalCatalogImage(db, {
          productId,
          listingId: listingId + 99,
          uploaded,
          append: true,
        }),
      ).rejects.toThrow("no longer owns");
    } finally {
      await client.close();
    }
  }, 60_000);
});

/** Builds a real normalized observation with independent materials and appearances.
 * @returns Confirmed fountain source fixture.
 * @throws When the representative page cannot be normalized.
 */
function observation(): MatthewItem {
  const item = normalizeMatthewPage({
    html: '<script type="application/ld+json">{"@type":"Product","name":"OG1 Fountain Pen #354 Titanium Satin Blue Grooved Bark","description":"Cartridge converter filling.","image":"https://images.squarespace-cdn.com/content/photo.png"}</script>',
    url: "https://www.matthewmartinmakes.com/shop/p/og1-304-z3ffm-ezys9",
    archived: false,
  });
  if (!item) throw new Error("Expected normalized fixture.");
  return {
    ...item,
    images: item.images.map((image) => ({ ...image, sourceImageId: "photo" })),
  };
}

/** Creates an isolated migrated database without accessing development or production data.
 * @returns Disposable database and the client that owns it.
 */
async function database(): Promise<{
  /** Disposable PostgreSQL runtime. */
  client: PGlite;
  /** Canonical typed connection. */
  db: Database;
}> {
  const client = new PGlite();
  await migrate(drizzle({ client }), {
    migrationsFolder: fileURLToPath(
      new URL("../../../../packages/database/drizzle", import.meta.url),
    ),
  });
  const db = drizzle({
    client,
    relations: schema.relations,
  }) as unknown as Database;
  await db
    .insert(schema.productType)
    .values({ name: "Fountain pen", slug: "fountain-pen" })
    .onConflictDoNothing();
  return { client, db };
}
