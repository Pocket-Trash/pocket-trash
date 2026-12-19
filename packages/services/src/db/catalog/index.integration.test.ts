import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Database } from "@package/database";
import { schema } from "@package/database";
import {
  createLogger,
  type LogEvent,
  type LogTransport,
  loggerMessages,
} from "@package/logger";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import { createDbServices } from "../index.js";

describe("catalog product persistence", () => {
  it("round-trips material combinations and preserves assignment identity across reorder", async () => {
    const client = new PGlite();
    const db = drizzle({ client, relations: schema.relations });

    try {
      const migrationsFolder = fileURLToPath(
        new URL("../../../../database/drizzle", import.meta.url),
      );
      await migratePglite(drizzle({ client }), { migrationsFolder });
      const [maker] = await db
        .insert(schema.maker)
        .values({ name: "Combination Maker", slug: "combination-maker" })
        .returning({ id: schema.maker.id });
      await db
        .insert(schema.productType)
        .values({ name: "Spinner", slug: "spinner" });
      const materials = await db
        .insert(schema.material)
        .values([
          { name: "Mokume", slug: "mokume" },
          { name: "Titanium", slug: "titanium" },
          { name: "Zirconium", slug: "zirconium" },
        ])
        .returning({
          id: schema.material.id,
          name: schema.material.name,
          slug: schema.material.slug,
        });
      await db.insert(schema.user).values({ clerkId: "combination-owner" });
      if (!maker) throw new Error("Combination maker was not created.");
      const bySlug = new Map(materials.map((row) => [row.slug, row]));
      const mokume = bySlug.get("mokume");
      const titanium = bySlug.get("titanium");
      const zirconium = bySlug.get("zirconium");
      if (!mokume || !titanium || !zirconium)
        throw new Error("Combination materials were not created.");

      const service = createDbServices(
        db as unknown as Database,
        createLogger({ app: "api", environment: "test" }),
      ).catalog;
      const actor = { clerkId: "combination-owner", role: "user" as const };
      const created = await service.createProduct({
        actor,
        finishOptions: [],
        makerId: maker.id,
        materialAssignments: [
          {
            weight: null,
            materials: [{ materialId: titanium.id, materialSpecificId: null }],
          },
          {
            weight: { unit: "g", value: "42" },
            materials: [
              { materialId: zirconium.id, materialSpecificId: null },
              { materialId: mokume.id, materialSpecificId: null },
            ],
          },
        ],
        name: "Material spinner",
        productTypeSlug: "spinner",
        slug: "material-spinner",
        specs: {
          bearing: "R188",
          weight: { unit: "g", value: "96" },
        },
      });
      const combined = created.materials.find(
        ({ materials: components }) => components.length === 2,
      );
      expect(combined).toEqual({
        assignmentId: expect.any(Number),
        weight: { unit: "g", value: "42" },
        materials: [
          { ...mokume, specific: null },
          { ...zirconium, specific: null },
        ],
      });
      if (!combined) throw new Error("Combined assignment was not hydrated.");

      const updated = await service.updateProduct({
        actor,
        finishOptions: [],
        makerId: maker.id,
        materialAssignments: [
          {
            weight: null,
            materials: [
              { materialId: mokume.id, materialSpecificId: null },
              { materialId: zirconium.id, materialSpecificId: null },
            ],
          },
          {
            weight: null,
            materials: [{ materialId: titanium.id, materialSpecificId: null }],
          },
        ],
        name: created.name,
        productId: created.id,
        productTypeSlug: "spinner",
        slug: created.slug,
        specs: {
          bearing: "R188",
          weight: { unit: "g", value: "96" },
        },
      });
      expect(updated.weight).toEqual({ unit: "g", value: "96" });
      expect(
        updated.materials.find(
          ({ materials: components }) => components.length === 2,
        ),
      ).toEqual(
        expect.objectContaining({
          assignmentId: combined.assignmentId,
          weight: null,
        }),
      );
      await expect(
        service.updateProduct({
          actor,
          finishOptions: [],
          makerId: maker.id,
          materialAssignments: [
            {
              weight: null,
              materials: [
                { materialId: mokume.id, materialSpecificId: null },
                { materialId: mokume.id, materialSpecificId: null },
              ],
            },
          ],
          name: created.name,
          productId: created.id,
          productTypeSlug: "spinner",
          slug: created.slug,
          specs: { bearing: "R188" },
        }),
      ).rejects.toThrow("web.materials.validation.duplicateAssignment");
      await expect(
        service.getProduct("spinner", created.slug, actor),
      ).resolves.toEqual(
        expect.objectContaining({
          weight: { unit: "g", value: "96" },
          materials: expect.arrayContaining([
            expect.objectContaining({ assignmentId: combined.assignmentId }),
          ]),
        }),
      );
      await db
        .insert(schema.productType)
        .values({
          isPartOrAccessory: true,
          name: "Slider plate",
          slug: "slider-plate",
        })
        .onConflictDoNothing();
      await expect(
        service.createProduct({
          actor,
          finishOptions: [],
          makerId: maker.id,
          materialAssignments: [
            {
              materials: [
                { materialId: titanium.id, materialSpecificId: null },
              ],
              weight: { unit: "g", value: "10" },
            },
          ],
          name: "Weighted plate",
          productTypeSlug: "slider-plate",
          slug: "weighted-plate",
          specs: {},
        }),
      ).rejects.toThrow("Material-specific weights are not allowed.");
    } finally {
      await client.close();
    }
  }, 30_000);

  it("classifies product types through an audited administrator update", async () => {
    const client = new PGlite();
    const db = drizzle({ client: client, relations: schema.relations });

    try {
      const migrationsFolder = fileURLToPath(
        new URL("../../../../database/drizzle", import.meta.url),
      );
      await migratePglite(drizzle({ client: client }), {
        migrationsFolder: migrationsFolder,
      });
      const [productType] = await db
        .insert(schema.productType)
        .values({ name: "Spinner", slug: "spinner" })
        .returning({ id: schema.productType.id });
      await db
        .insert(schema.user)
        .values([
          { clerkId: "admin-product-type" },
          { clerkId: "user-product-type" },
        ]);
      if (!productType)
        throw new Error("Product type fixture was not created.");

      const logEvents: LogEvent[] = [];
      const transport: LogTransport = {
        /**
         * Captures a structured log event.
         *
         * @param event - Event emitted by the catalog service.
         * @returns Nothing.
         */
        log(event) {
          logEvents.push(event);
        },
      };
      const logger = createLogger({
        app: "api",
        environment: "test",
        transports: [transport],
      });
      const service = createDbServices(
        db as unknown as Database,
        logger,
      ).catalog;

      await expect(service.listProductTypes()).resolves.toEqual(
        expect.arrayContaining([
          {
            id: productType.id,
            imageAlt: "No image set",
            imageUrl: "https://cdn.pocket-trash.app/assets/static/no-image.png",
            isPartOrAccessory: false,
            name: "Spinner",
            slug: "spinner",
          },
        ]),
      );
      await expect(
        service.listTrendsProductTypeConfigurations(),
      ).resolves.toEqual(
        expect.arrayContaining([
          {
            id: productType.id,
            includeInTrends: true,
            isPartOrAccessory: false,
            name: "Spinner",
            slug: "spinner",
          },
        ]),
      );
      await expect(
        service.setProductTypeTrendsInclusion({
          actor: { clerkId: "admin-product-type", role: "admin" },
          includeInTrends: false,
          productTypeId: productType.id,
        }),
      ).rejects.toThrow("Product type does not exist.");
      await expect(
        service.setProductTypePartOrAccessory({
          actor: { clerkId: "user-product-type", role: "user" },
          isPartOrAccessory: true,
          productTypeId: productType.id,
        }),
      ).rejects.toThrow("Product type does not exist.");
      await expect(
        service.setProductTypePartOrAccessory({
          actor: { clerkId: "admin-product-type", role: "admin" },
          isPartOrAccessory: true,
          productTypeId: productType.id,
        }),
      ).resolves.toEqual({
        id: productType.id,
        imageAlt: "No image set",
        imageUrl: "https://cdn.pocket-trash.app/assets/static/no-image.png",
        isPartOrAccessory: true,
        name: "Spinner",
        slug: "spinner",
      });
      await logger.flush();
      expect(logEvents).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: `${loggerMessages.database.catalog.setProductTypePartOrAccessory}.succeeded`,
          }),
        ]),
      );
      await expect(
        service.setProductTypePartOrAccessory({
          actor: { clerkId: "admin-product-type", role: "admin" },
          isPartOrAccessory: true,
          productTypeId: productType.id + 1,
        }),
      ).rejects.toThrow("Product type does not exist.");

      await expect(service.listProductTypes()).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: productType.id,
            isPartOrAccessory: true,
          }),
        ]),
      );
      await expect(
        service.setProductTypeTrendsInclusion({
          actor: { clerkId: "user-product-type", role: "user" },
          includeInTrends: true,
          productTypeId: productType.id,
        }),
      ).rejects.toThrow("Product type does not exist.");
      await expect(
        service.setProductTypeTrendsInclusion({
          actor: { clerkId: "admin-product-type", role: "admin" },
          includeInTrends: true,
          productTypeId: productType.id,
        }),
      ).resolves.toEqual({
        id: productType.id,
        includeInTrends: true,
        isPartOrAccessory: true,
        name: "Spinner",
        slug: "spinner",
      });
      await expect(db.select().from(schema.auditEvent)).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: "products.product_type.classification_changed",
            afterState: { isPartOrAccessory: true },
            beforeState: { isPartOrAccessory: false },
            permission: "products.manage",
          }),
          expect.objectContaining({
            action: "products.product_type.trends_inclusion_changed",
            afterState: { includeInTrends: true },
            beforeState: { includeInTrends: false },
            permission: "products.manage",
          }),
        ]),
      );
    } finally {
      await client.close();
    }
  }, 30_000);

  it("normalizes, constrains, lists, and audits maker-scoped terminology aliases", async () => {
    const client = new PGlite();
    const db = drizzle({ client: client, relations: schema.relations });

    try {
      const migrationsFolder = fileURLToPath(
        new URL("../../../../database/drizzle", import.meta.url),
      );
      await migratePglite(drizzle({ client: client }), {
        migrationsFolder: migrationsFolder,
      });
      const [maker] = await db
        .insert(schema.maker)
        .values({ name: "Alias Maker", slug: "alias-maker" })
        .returning({ id: schema.maker.id });
      const [productType] = await db
        .insert(schema.productType)
        .values({ name: "Slider Insert", slug: "slider-insert" })
        .returning({ id: schema.productType.id });
      if (!productType) throw new Error("Alias product type was not created.");
      await db.insert(schema.catalogTerminologyConcept).values({
        canonicalLabelFallback: "Slider Insert",
        canonicalLabelKey: "catalog.productTypes.slider-insert",
        key: "slider-insert",
        namespace: "product-type",
        normalizedCanonicalLabel: "slider insert",
      });
      const [refillGroup] = await db
        .select({ id: schema.catalogTerminologyConcept.id })
        .from(schema.catalogTerminologyConcept)
        .where(
          and(
            eq(
              schema.catalogTerminologyConcept.namespace,
              "refill-compatibility-group",
            ),
            eq(schema.catalogTerminologyConcept.key, "energel"),
          ),
        );
      await db.insert(schema.user).values({ clerkId: "admin-alias" });
      if (!maker || !refillGroup)
        throw new Error("Alias fixtures were not created.");
      await db.insert(schema.catalogTerminologyAlias).values({
        canonicalNamespace: "refill-compatibility-group",
        conceptId: refillGroup.id,
        isPreferred: true,
        label: "Floatune",
        makerId: maker.id,
        normalizedValue: "floatune",
      });

      const service = createDbServices(
        db as unknown as Database,
        createLogger({ app: "api", environment: "test" }),
      ).catalog;
      const input = {
        actor: { clerkId: "admin-alias", role: "admin" as const },
        canonicalKey: "slider-insert" as const,
        canonicalNamespace: "product-type" as const,
        isPreferred: true,
        label: "  CASSÉTTE  ",
        makerId: maker.id,
      };

      await expect(service.createTerminologyAlias(input)).resolves.toEqual(
        expect.objectContaining({
          canonicalKey: "slider-insert",
          label: "CASSÉTTE",
          normalizedValue: "cassette",
        }),
      );
      await expect(
        service.createTerminologyAlias({
          ...input,
          isPreferred: false,
          label: "cassette",
        }),
      ).rejects.toThrow("Alias already exists");
      await expect(service.listTerminologyAliases()).resolves.toEqual([
        expect.objectContaining({ makerName: "Alias Maker" }),
      ]);

      const events = await db.select().from(schema.auditEvent);
      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: "products.terminology_alias.created",
            permission: "products.manage",
          }),
        ]),
      );
    } finally {
      await client.close();
    }
  }, 30_000);

  it("round-trips source details and enforces approval transitions", async () => {
    const client = new PGlite();
    const db = drizzle({ client: client, relations: schema.relations });

    try {
      const migrationsFolder = fileURLToPath(
        new URL("../../../../database/drizzle", import.meta.url),
      );
      await migratePglite(drizzle({ client: client }), {
        migrationsFolder: migrationsFolder,
      });
      const [maker] = await db
        .insert(schema.maker)
        .values({ name: "Maker", slug: "maker" })
        .returning({ id: schema.maker.id });
      const [productType] = await db
        .insert(schema.productType)
        .values({ name: "Spinner", slug: "spinner" })
        .returning({ id: schema.productType.id });
      const [finish] = await db
        .insert(schema.finish)
        .values({ name: "Stonewashed", slug: "stonewashed" })
        .returning({ id: schema.finish.id });
      const [material] = await db
        .insert(schema.material)
        .values({ name: "Titanium", slug: "titanium" })
        .returning({ id: schema.material.id });
      const [pattern] = await db
        .insert(schema.pattern)
        .values({ name: "Honeycomb", slug: "honeycomb" })
        .returning({ id: schema.pattern.id });
      if (!maker || !productType || !finish || !material || !pattern) {
        throw new Error("Catalog fixtures were not created.");
      }

      await db
        .insert(schema.user)
        .values([{ clerkId: "user-test" }, { clerkId: "admin-test" }]);
      const service = createDbServices(
        db as unknown as Database,
        createLogger({ app: "api", environment: "test" }),
      ).catalog;
      const created = await service.createProduct({
        actor: { clerkId: "user-test", role: "user" },
        description: "Created description",
        finishOptions: [
          {
            colorEffectId: null,
            colorIds: [],
            finishIds: [finish.id],
            patternId: pattern.id,
          },
        ],
        makerId: maker.id,
        productLinks: [
          "https://maker.example/spinner/",
          "https://shop.example/spinner",
        ],
        materialAssignments: [
          {
            weight: null,
            materials: [{ materialId: material.id, materialSpecificId: null }],
          },
        ],
        name: "Spinner",
        productTypeSlug: "spinner",
        slug: "spinner",
        specs: { bearing: "R188", spinDiameter: { unit: "mm", value: "52" } },
      });

      expect(created).toEqual(
        expect.objectContaining({
          approvalStatus: "pending",
          bearing: "R188",
          description: "Created description",
          productLinks: [
            expect.objectContaining({
              isValid: true,
              position: 0,
              url: "https://maker.example/spinner",
            }),
            expect.objectContaining({
              isValid: true,
              position: 1,
              url: "https://shop.example/spinner",
            }),
          ],
          spinDiameter: { unit: "mm", value: "52" },
        }),
      );
      expect(created.finishOptions[0]?.pattern).toEqual({
        id: pattern.id,
        name: "Honeycomb",
        slug: "honeycomb",
      });
      await expect(
        service.getProduct("spinner", "spinner"),
      ).resolves.toBeNull();
      await expect(
        service.getProduct("spinner", "spinner", {
          clerkId: "other-user",
          role: "user",
        }),
      ).resolves.toBeNull();
      await expect(
        service.getProduct("spinner", "spinner", {
          clerkId: "admin-test",
          role: "admin",
        }),
      ).resolves.toEqual(expect.objectContaining({ id: created.id }));
      await expect(
        service.decideProductApproval({
          action: "approve",
          actor: { clerkId: "user-test", role: "user" },
          productId: created.id,
          reason: "Ready",
        }),
      ).rejects.toThrow("Product does not exist.");
      await expect(
        service.decideProductApproval({
          action: "approve",
          actor: { clerkId: "admin-test", role: "admin" },
          productId: created.id,
          reason: " ",
        }),
      ).rejects.toThrow("A decision reason is required.");
      await expect(
        service.decideProductApproval({
          action: "approve",
          actor: { clerkId: "admin-test", role: "admin" },
          productId: created.id,
          reason: "Ready for the catalog",
        }),
      ).resolves.toMatchObject({ approvalStatus: "approved" });
      const sharedPreviewUrl =
        "https://cdn.example.test/images/preview/products/1000/shared.png?format=webp&quality=85";
      await db.insert(schema.productImage).values({
        contentType: "image/png",
        fileName: "shared.png",
        objectPath: "images/preview/products/1000/shared.png",
        position: 0,
        productId: created.id,
        sha256: "a".repeat(64),
        size: 1,
        storageOwned: false,
        url: sharedPreviewUrl,
      });
      await expect(service.getProduct("spinner", "spinner")).resolves.toEqual(
        expect.objectContaining({
          approvalStatus: "approved",
          id: created.id,
          images: [expect.objectContaining({ url: sharedPreviewUrl })],
        }),
      );
      await expect(
        service.decideProductApproval({
          action: "reject",
          actor: { clerkId: "admin-test", role: "admin" },
          productId: created.id,
          reason: "Invalid direct transition",
        }),
      ).rejects.toThrow("Approval transition is invalid.");
      await expect(
        service.decideProductApproval({
          action: "reverse",
          actor: { clerkId: "admin-test", role: "admin" },
          productId: created.id,
          reason: "Needs another review",
        }),
      ).resolves.toMatchObject({ approvalStatus: "pending" });
      await expect(
        service.decideProductApproval({
          action: "reject",
          actor: { clerkId: "admin-test", role: "admin" },
          productId: created.id,
          reason: "Not suitable",
        }),
      ).resolves.toMatchObject({ approvalStatus: "rejected" });

      const productLink = created.productLinks[0];
      const secondProductLink = created.productLinks[1];
      if (!productLink || !secondProductLink)
        throw new Error("Product-link fixtures are required.");
      await service.setProductLinkValidity({
        actor: { clerkId: "admin-test", role: "admin" },
        isValid: false,
        linkId: productLink.id,
        productId: created.id,
        reason: "Broken source link",
      });
      const updated = await service.updateProduct({
        actor: { clerkId: "user-test", role: "user" },
        description: "Edited description",
        finishOptions: [
          {
            colorEffectId: null,
            colorIds: [],
            finishIds: [finish.id],
            patternId: pattern.id,
          },
        ],
        makerId: maker.id,
        productLinks: [
          "https://shop.example/spinner",
          "https://maker.example/spinner/",
          "https://stockist.example/spinner",
        ],
        materialAssignments: [
          {
            weight: null,
            materials: [{ materialId: material.id, materialSpecificId: null }],
          },
        ],
        name: "Edited spinner",
        productId: created.id,
        productTypeSlug: "spinner",
        slug: "edited-spinner",
        specs: {
          bearing: "One Drop",
          spinDiameter: { unit: "mm", value: "54" },
        },
      });

      expect(updated).toEqual(
        expect.objectContaining({
          bearing: "One Drop",
          description: "Edited description",
          productLinks: [
            expect.objectContaining({
              id: secondProductLink.id,
              isValid: true,
              position: 0,
              url: "https://shop.example/spinner",
            }),
            expect.objectContaining({
              id: productLink.id,
              isValid: false,
              position: 1,
              url: "https://maker.example/spinner",
            }),
            expect.objectContaining({
              isValid: true,
              position: 2,
              url: "https://stockist.example/spinner",
            }),
          ],
          spinDiameter: { unit: "mm", value: "54" },
        }),
      );

      const carbon = await service.createMaterial({
        actor: { clerkId: "admin-test", role: "admin" },
        description: "Lightweight composite.",
        name: "Carbon Fiber",
      });
      await expect(
        service.createMaterial({
          actor: { clerkId: "admin-test", role: "admin" },
          description: null,
          name: "Carbon/Fiber",
        }),
      ).rejects.toThrow("web.materials.validation.slugCollision");
      expect(carbon).toEqual(
        expect.objectContaining({
          description: "Lightweight composite.",
          slug: "carbon-fiber",
        }),
      );

      const renamed = await service.updateMaterial({
        actor: { clerkId: "admin-test", role: "admin" },
        description: null,
        materialId: carbon.id,
        name: "Forged Carbon",
      });
      expect(renamed).toEqual(
        expect.objectContaining({
          description: null,
          name: "Forged Carbon",
          slug: "carbon-fiber",
        }),
      );
      await service.attachImages({
        actor: { clerkId: "admin-test", role: "admin" },
        files: [
          {
            contentType: "image/png",
            fileName: "carbon.png",
            kind: "image",
            objectPath: `images/materials/${carbon.id}/carbon.png`,
            position: 0,
            sha256: "a".repeat(64),
            size: 10,
            url: `https://cdn.test/materials/${carbon.id}/carbon.png`,
          },
        ],
        target: { id: carbon.id, type: "material" },
      });
      const withImage = await service.getAdminMaterial(carbon.id, {
        clerkId: "admin-test",
        role: "admin",
      });
      const imageId = withImage?.images[0]?.id;
      expect(imageId).toEqual(expect.any(Number));
      if (!imageId) throw new Error("Material image was not created.");
      await service.softDeleteImage({
        actor: { clerkId: "admin-test", role: "admin" },
        imageId,
        targetType: "material",
      });
      expect(
        (
          await service.getAdminMaterial(carbon.id, {
            clerkId: "admin-test",
            role: "admin",
          })
        )?.images[0]?.deletedAt,
      ).toEqual(expect.any(Date));
      await service.restoreImage({
        actor: { clerkId: "admin-test", role: "admin" },
        imageId,
        targetType: "material",
      });
      expect(
        (
          await service.getAdminMaterial(carbon.id, {
            clerkId: "admin-test",
            role: "admin",
          })
        )?.images[0]?.deletedAt,
      ).toBeNull();
      await expect(
        service.getAdminMaterial(carbon.id, {
          clerkId: "user-test",
          role: "user",
        }),
      ).rejects.toThrow("Material does not exist.");
      await expect(
        service.listAdminMaterials({ clerkId: "admin-test", role: "admin" }),
      ).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: carbon.id, slug: "carbon-fiber" }),
        ]),
      );
    } finally {
      await client.close();
    }
  }, 30_000);

  it("round-trips slider subtypes and keeps reviewed relationships distinct", async () => {
    const client = new PGlite();
    const db = drizzle({ client: client, relations: schema.relations });

    try {
      const migrationsFolder = fileURLToPath(
        new URL("../../../../database/drizzle", import.meta.url),
      );
      await migratePglite(drizzle({ client: client }), {
        migrationsFolder: migrationsFolder,
      });
      const [maker] = await db
        .insert(schema.maker)
        .values({ name: "Slider Maker", slug: "slider-maker" })
        .returning({ id: schema.maker.id });
      const productTypes = await db
        .insert(schema.productType)
        .values([
          { name: "Slider", slug: "slider" },
          { name: "Slider Plate", slug: "slider-plate" },
          { name: "Slider Insert", slug: "slider-insert" },
        ])
        .returning({ id: schema.productType.id });
      const [material] = await db
        .insert(schema.material)
        .values({ name: "Titanium", slug: "titanium" })
        .returning({ id: schema.material.id });
      if (!maker || productTypes.length !== 3 || !material) {
        throw new Error("Slider fixtures were not created.");
      }

      await db
        .insert(schema.user)
        .values([{ clerkId: "user-test" }, { clerkId: "admin-test" }]);
      const service = createDbServices(
        db as unknown as Database,
        createLogger({ app: "api", environment: "test" }),
      ).catalog;
      const admin = { clerkId: "admin-test", role: "admin" as const };
      const plate = await service.createProduct({
        actor: admin,
        finishOptions: [],
        makerId: maker.id,
        materialAssignments: [
          {
            weight: null,
            materials: [{ materialId: material.id, materialSpecificId: null }],
          },
        ],
        name: "Matched Plates",
        productTypeSlug: "slider-plate",
        slug: "matched-plates",
        specs: {},
      });
      const insert = await service.createProduct({
        actor: admin,
        finishOptions: [],
        magnetLayout: "2x4",
        makerId: maker.id,
        materialAssignments: [
          {
            weight: null,
            materials: [{ materialId: material.id, materialSpecificId: null }],
          },
        ],
        name: "Cassette Insert",
        productTypeSlug: "slider-insert",
        slug: "cassette-insert",
        specs: {},
      });
      const slider = await service.createProduct({
        actor: admin,
        finishOptions: [],
        includedInsertProductId: insert.id,
        includedPlateProductId: plate.id,
        makerId: maker.id,
        materialAssignments: [
          {
            weight: null,
            materials: [{ materialId: material.id, materialSpecificId: null }],
          },
        ],
        name: "Rail Slider",
        productTypeSlug: "slider",
        slug: "rail-slider",
        specs: {
          length: { unit: "mm", value: "52" },
          thickness: { unit: "mm", value: "12" },
          usesInserts: true,
          weight: { unit: "g", value: "96" },
          width: { unit: "mm", value: "24" },
        },
      });

      expect(slider).toEqual(
        expect.objectContaining({
          clickCount: 3,
          magnetLayout: "2x4",
          usesInserts: true,
          weight: { unit: "g", value: "96" },
        }),
      );
      expect(slider.includedPlate).toEqual(
        expect.objectContaining({
          id: plate.id,
          productTypeSlug: "slider-plate",
        }),
      );
      expect(slider.includedInsert).toEqual(
        expect.objectContaining({
          id: insert.id,
          productTypeSlug: "slider-insert",
        }),
      );
      expect(plate).toEqual(
        expect.objectContaining({
          length: null,
          usesInserts: null,
          weight: null,
        }),
      );
      const bodySlider = await service.createProduct({
        actor: admin,
        finishOptions: [],
        magnetLayout: "2x2",
        makerId: maker.id,
        materialAssignments: [
          {
            weight: null,
            materials: [{ materialId: material.id, materialSpecificId: null }],
          },
        ],
        name: "Body Slider",
        productTypeSlug: "slider",
        slug: "body-slider",
        specs: { usesInserts: false },
      });
      expect(bodySlider).toMatchObject({ clickCount: 1, magnetLayout: "2x2" });
      await expect(
        service.createProduct({
          actor: admin,
          finishOptions: [],
          includedInsertProductId: insert.id,
          magnetLayout: "2x3",
          makerId: maker.id,
          materialAssignments: [
            {
              weight: null,
              materials: [
                { materialId: material.id, materialSpecificId: null },
              ],
            },
          ],
          name: "Duplicate Insert Layout",
          productTypeSlug: "slider",
          slug: "duplicate-insert-layout",
          specs: { usesInserts: true },
        }),
      ).rejects.toThrow("exact included insert owns the magnet layout");
      await expect(
        service.deleteProduct({
          actor: admin,
          confirmed: true,
          productId: plate.id,
          reason: "Remove referenced component",
        }),
      ).resolves.toBe(false);
    } finally {
      await client.close();
    }
  }, 30_000);

  it("orders canonical meaningful updates without approval or privacy churn", async () => {
    const client = new PGlite();
    const db = drizzle({ client: client, relations: schema.relations });

    try {
      const migrationsFolder = fileURLToPath(
        new URL("../../../../database/drizzle", import.meta.url),
      );
      await migratePglite(drizzle({ client: client }), {
        migrationsFolder: migrationsFolder,
      });
      const [maker] = await db
        .insert(schema.maker)
        .values({ name: "Recent Maker", slug: "recent-maker" })
        .returning({ id: schema.maker.id });
      await db
        .insert(schema.productType)
        .values({ name: "Spinner", slug: "spinner" });
      const [material] = await db
        .insert(schema.material)
        .values({ name: "Titanium", slug: "titanium" })
        .returning({ id: schema.material.id });
      await db.insert(schema.user).values({ clerkId: "admin-recent" });
      if (!maker || !material)
        throw new Error("Recent-product fixtures were not created.");

      const service = createDbServices(
        db as unknown as Database,
        createLogger({ app: "api", environment: "test" }),
      ).catalog;
      const actor = { clerkId: "admin-recent", role: "admin" as const };
      const created = [];
      for (const [name, slug] of [
        ["Beta", "beta"],
        ["Alpha", "alpha-one"],
        ["Alpha", "alpha-two"],
      ] as const) {
        created.push(
          await service.createProduct({
            actor,
            finishOptions: [],
            makerId: maker.id,
            materialAssignments: [
              {
                weight: null,
                materials: [
                  { materialId: material.id, materialSpecificId: null },
                ],
              },
            ],
            name,
            productTypeSlug: "spinner",
            slug,
            specs: { bearing: "R188" },
          }),
        );
      }
      const [beta, alphaOne, alphaTwo] = created;
      if (!beta || !alphaOne || !alphaTwo)
        throw new Error("Recent products were not created.");
      const baseline = new Date("2026-01-01T00:00:00.000Z");
      const misleadingSubtypeDate = new Date("2030-01-01T00:00:00.000Z");
      await db.update(schema.product).set({ updatedAt: baseline });
      await db
        .update(schema.productDetailSpinner)
        .set({ updatedAt: misleadingSubtypeDate })
        .where(eq(schema.productDetailSpinner.id, beta.id));

      await expect(service.listProducts(undefined, actor)).resolves.toEqual([
        expect.objectContaining({ id: alphaOne.id, updatedAt: baseline }),
        expect.objectContaining({ id: alphaTwo.id, updatedAt: baseline }),
        expect.objectContaining({ id: beta.id, updatedAt: baseline }),
      ]);

      await service.decideProductApproval({
        action: "approve",
        actor,
        productId: beta.id,
        reason: "Ready",
      });
      await service.setVisibility({
        actor,
        isPrivate: true,
        productId: beta.id,
      });
      await service.setVisibility({
        actor,
        isPrivate: false,
        productId: beta.id,
      });
      const [moderated] = await db
        .select({ updatedAt: schema.product.updatedAt })
        .from(schema.product)
        .where(eq(schema.product.id, beta.id));
      expect(moderated?.updatedAt).toEqual(baseline);

      const updated = await service.updateProduct({
        actor,
        finishOptions: [],
        makerId: maker.id,
        materialAssignments: [
          {
            weight: null,
            materials: [{ materialId: material.id, materialSpecificId: null }],
          },
        ],
        name: beta.name,
        productId: beta.id,
        productTypeSlug: "spinner",
        slug: beta.slug,
        specs: { bearing: "One Drop" },
      });
      expect(updated.updatedAt.getTime()).toBeGreaterThan(baseline.getTime());
      expect((await service.listProducts(undefined, actor))[0]?.id).toBe(
        beta.id,
      );

      await db
        .update(schema.product)
        .set({ updatedAt: baseline })
        .where(eq(schema.product.id, beta.id));
      await service.attachImages({
        actor,
        files: [
          {
            contentType: "image/jpeg",
            fileName: "beta.jpg",
            kind: "image",
            objectPath: "images/test/products/beta.jpg",
            position: 0,
            sha256: "a".repeat(64),
            size: 12,
            url: "https://cdn.example/beta.jpg",
          },
        ],
        target: { id: beta.id, type: "product" },
      });
      const [image] = await db
        .select({ id: schema.productImage.id })
        .from(schema.productImage)
        .where(eq(schema.productImage.productId, beta.id));
      const [afterImage] = await db
        .select({ updatedAt: schema.product.updatedAt })
        .from(schema.product)
        .where(eq(schema.product.id, beta.id));
      expect(afterImage?.updatedAt.getTime()).toBeGreaterThan(
        baseline.getTime(),
      );
      if (!image) throw new Error("Product image was not created.");

      await db
        .update(schema.product)
        .set({ updatedAt: baseline })
        .where(eq(schema.product.id, beta.id));
      await service.softDeleteImage({
        actor,
        imageId: image.id,
        targetType: "product",
      });
      const [afterDeletion] = await db
        .select({ updatedAt: schema.product.updatedAt })
        .from(schema.product)
        .where(eq(schema.product.id, beta.id));
      expect(afterDeletion?.updatedAt.getTime()).toBeGreaterThan(
        baseline.getTime(),
      );

      await db
        .update(schema.product)
        .set({ updatedAt: baseline })
        .where(eq(schema.product.id, beta.id));
      await service.restoreImage({
        actor,
        imageId: image.id,
        targetType: "product",
      });
      const [afterRestore] = await db
        .select({ updatedAt: schema.product.updatedAt })
        .from(schema.product)
        .where(eq(schema.product.id, beta.id));
      expect(afterRestore?.updatedAt.getTime()).toBeGreaterThan(
        baseline.getTime(),
      );
    } finally {
      await client.close();
    }
  }, 30_000);
});
