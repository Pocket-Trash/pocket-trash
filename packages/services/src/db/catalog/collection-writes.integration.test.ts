import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Database } from "@package/database";
import { schema } from "@package/database";
import { createNoopLogger } from "@package/logger";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collectionAddSchema } from "../../collection-input.js";
import { CollectionRuleError, createDbServices } from "../index.js";

/** How one fixture product is set up. */
type ProductFixture = {
  /** Product type slug. */
  type: string;
  /** Hidden from other users. */
  private?: true;
  /** Owned by the viewer rather than the other user. */
  own?: true;
  /** Awaiting staff approval. */
  pending?: true;
};

/** Product slugs, each with the type, owner, and visibility the tests need. */
const productFixtures = {
  "public-spinner": { type: "spinner" },
  "private-spinner": { type: "spinner", private: true },
  "own-pending-spinner": { type: "spinner", own: true, pending: true },
  "other-pending-spinner": { type: "spinner", pending: true },
  "public-button": { type: "spinner-button" },
  "private-button": { type: "spinner-button", private: true },
  "public-slider": { type: "slider" },
  "private-slider": { type: "slider", private: true },
  "public-pen": { type: "pen" },
  "private-pen": { type: "pen", private: true },
  "public-refill": { type: "refill" },
  "turned-private-spinner": { type: "spinner" },
  "turned-private-refill": { type: "refill" },
  "private-refill": { type: "refill", private: true },
} as const satisfies Record<string, ProductFixture>;

/** Product fixture slug. */
type ProductSlug = keyof typeof productFixtures;

describe("collection writes", () => {
  const client = new PGlite();
  const db = drizzle({
    client,
    relations: schema.relations,
  }) as unknown as Database;
  const service = createDbServices(
    db,
    createNoopLogger({ app: "test", environment: "test" }),
  ).collections;
  const actor = { clerkId: "user_viewer", role: "user" as const };
  const editor = { clerkId: "user_editor", role: "editor" as const };
  const ids = new Map<ProductSlug, number>();
  const materialIds = new Map<ProductSlug, number>();
  let collectionId = 0;
  let editorCollectionId = 0;
  let finishId = 0;
  let viewerUserId = 0;

  /**
   * Returns a fixture's product ID.
   *
   * @param slug - Fixture slug.
   * @returns The product ID.
   * @throws When the fixture was not created.
   */
  const id = (slug: ProductSlug) => {
    const value = ids.get(slug);
    if (!value) throw new Error(`Missing product ${slug}.`);
    return value;
  };

  /**
   * Returns a fixture's material assignment ID.
   *
   * @param slug - Fixture slug.
   * @returns The material assignment ID.
   * @throws When the fixture was not created.
   */
  const material = (slug: ProductSlug) => {
    const value = materialIds.get(slug);
    if (!value) throw new Error(`Missing material for ${slug}.`);
    return value;
  };

  /**
   * Adds one owned spinner.
   *
   * @param spinner - Spinner fixture.
   * @param button - Optional button fixture.
   * @param as - Acting user and their collection; the viewer by default.
   * @returns The created item IDs.
   */
  const addSpinner = async (
    spinner: ProductSlug,
    button?: ProductSlug,
    as = { actor: actor as typeof actor | typeof editor, collectionId: 0 },
  ) =>
    await service.addSpinner({
      actor: as.actor,
      buttonCustomFinish: null,
      buttonFinishOptionId: null,
      buttonMaterialAssignmentId: button ? material(button) : null,
      buttonProductId: button ? id(button) : null,
      collectionId: as.collectionId || collectionId,
      displayName: spinner,
      spinnerCustomFinish: null,
      spinnerFinishOptionId: null,
      spinnerMaterialAssignmentId: material(spinner),
      spinnerProductId: id(spinner),
    });

  /**
   * Adds one owned pen.
   *
   * @param pen - Pen fixture.
   * @param refill - Optional installed refill fixture.
   * @returns The created item ID.
   */
  const addPen = async (pen: ProductSlug, refill?: ProductSlug) =>
    await service.addPenProduct({
      actor,
      collectionId,
      customFinish: null,
      displayName: pen,
      finishOptionId: null,
      installedPenPartCollectionItemIds: [],
      installedRefillOfferingId: null,
      installedRefillProductId: refill ? id(refill) : null,
      materialAssignmentId: material(pen),
      productId: id(pen),
      productTypeSlug: "pen",
      serialNumber: null,
    });

  beforeAll(async () => {
    await migrate(drizzle({ client }), {
      migrationsFolder: fileURLToPath(
        new URL("../../../../database/drizzle", import.meta.url),
      ),
    });
    const [viewer, other, editorUser] = await db
      .insert(schema.user)
      .values([
        { clerkId: actor.clerkId, username: "Viewer" },
        { clerkId: "user_other", username: "Other" },
        { clerkId: editor.clerkId, username: "Editor" },
      ])
      .returning();
    const [maker] = await db
      .insert(schema.maker)
      .values({ name: "Visibility maker", slug: "visibility-maker" })
      .returning();
    const [titanium] = await db
      .insert(schema.material)
      .values({ name: "Titanium", slug: "titanium" })
      .returning();
    const [gloss] = await db
      .insert(schema.finish)
      .values({ name: "Gloss", slug: "gloss" })
      .returning();
    if (!viewer || !other || !editorUser || !maker || !titanium || !gloss)
      throw new Error("Fixtures missing.");
    finishId = gloss.id;
    viewerUserId = viewer.id;
    const types = await db
      .select({ id: schema.productType.id, slug: schema.productType.slug })
      .from(schema.productType);
    const typeId = new Map(types.map((type) => [type.slug, type.id]));
    for (const slug of ["spinner", "spinner-button", "slider"]) {
      if (typeId.has(slug)) continue;
      const [created] = await db
        .insert(schema.productType)
        .values({ name: slug, slug })
        .returning();
      if (created) typeId.set(slug, created.id);
    }
    const products = await db.transaction(async (tx) => {
      const created = await tx
        .insert(schema.product)
        .values(
          Object.entries(productFixtures).map(([slug, fixture]) => ({
            approvalStatus:
              "pending" in fixture
                ? ("pending" as const)
                : ("approved" as const),
            isPrivate: "private" in fixture,
            makerId: maker.id,
            name: slug,
            ownerClerkId: "own" in fixture ? viewer.clerkId : other.clerkId,
            productTypeId: typeId.get(fixture.type)!,
            slug,
          })),
        )
        .returning({ id: schema.product.id, slug: schema.product.slug });
      for (const product of created)
        ids.set(product.slug as ProductSlug, product.id);
      /**
       * Lists the IDs of every fixture of one product type.
       *
       * @param type - Product type slug.
       * @returns Detail-row IDs for that type.
       */
      const bySlug = (type: string) =>
        (Object.keys(productFixtures) as ProductSlug[])
          .filter((slug) => productFixtures[slug].type === type)
          .map((slug) => ({ id: id(slug) }));
      await tx.insert(schema.productDetailSpinner).values(bySlug("spinner"));
      await tx
        .insert(schema.productDetailSpinnerButton)
        .values(bySlug("spinner-button"));
      await tx.insert(schema.productDetailSlider).values(
        bySlug("slider").map((row) => ({
          ...row,
          magnetLayout: "2x4" as const,
          usesInserts: false,
        })),
      );
      await tx.insert(schema.productDetailPen).values(
        bySlug("pen").map((row) => ({
          ...row,
          clipInterchangeable: true,
          tipInterchangeable: true,
        })),
      );
      await tx.insert(schema.productDetailRefill).values(
        bySlug("refill").map((row) => ({
          ...row,
          makerId: maker.id,
          model: `RF-${row.id}`,
          normalizedModel: `rf-${row.id}`,
        })),
      );
      return created;
    });
    const assignments = await db
      .insert(schema.productMaterial)
      .values(products.map((product) => ({ productId: product.id })))
      .returning({
        id: schema.productMaterial.id,
        productId: schema.productMaterial.productId,
      });
    await db.insert(schema.productMaterialComponent).values(
      assignments.map((assignment) => ({
        materialId: titanium.id,
        productMaterialId: assignment.id,
      })),
    );
    for (const assignment of assignments) {
      const slug = products.find(
        (product) => product.id === assignment.productId,
      )?.slug as ProductSlug;
      materialIds.set(slug, assignment.id);
    }
    const [collection, editorCollection] = await db
      .insert(schema.userCollection)
      .values([
        { name: "Mine", normalizedName: "mine", ownerId: viewer.id },
        { name: "Staff", normalizedName: "staff", ownerId: editorUser.id },
      ])
      .returning();
    if (!collection || !editorCollection)
      throw new Error("Collection missing.");
    collectionId = collection.id;
    editorCollectionId = editorCollection.id;
  });

  afterAll(async () => {
    await client.close();
  });

  it("rejects another user's private spinner, button, slider, pen, and refill", async () => {
    await expect(addSpinner("private-spinner")).rejects.toThrow(
      "Product does not exist.",
    );
    await expect(addSpinner("other-pending-spinner")).rejects.toThrow(
      "Product does not exist.",
    );
    await expect(
      addSpinner("public-spinner", "private-button"),
    ).rejects.toThrow("Product does not exist.");
    await expect(
      service.addSpinnerButton({
        actor,
        collectionId,
        customFinish: null,
        displayName: "Button",
        finishOptionId: null,
        materialAssignmentId: material("private-button"),
        productId: id("private-button"),
      }),
    ).rejects.toThrow("Product does not exist.");
    await expect(
      service.addSliderProduct({
        actor,
        collectionId,
        customFinish: null,
        displayName: "Slider",
        finishOptionId: null,
        materialAssignmentId: material("private-slider"),
        productId: id("private-slider"),
        productTypeSlug: "slider",
      }),
    ).rejects.toThrow("Product does not exist.");
    await expect(addPen("private-pen")).rejects.toThrow(
      "Product does not exist.",
    );
    await expect(addPen("public-pen", "private-refill")).rejects.toThrow(
      "Product does not exist.",
    );
  });

  it("adds the user's own pending product", async () => {
    await expect(addSpinner("own-pending-spinner")).resolves.toMatchObject({
      spinnerItemId: expect.any(Number),
    });
  });

  it("lets catalog staff add another user's private product", async () => {
    await expect(
      addSpinner("private-spinner", undefined, {
        actor: editor,
        collectionId: editorCollectionId,
      }),
    ).resolves.toMatchObject({ spinnerItemId: expect.any(Number) });
  });

  it("rejects switching a pen to a private refill but saves an unchanged one", async () => {
    const penItemId = await addPen("public-pen", "public-refill");
    await expect(
      service.updateItem({
        actor,
        collectionItemId: penItemId,
        customFinish: null,
        displayName: "Pen",
        finishOptionId: null,
        installedRefillProductId: id("private-refill"),
      }),
    ).rejects.toThrow("Product does not exist.");
    await db
      .update(schema.product)
      .set({ isPrivate: true })
      .where(eq(schema.product.id, id("public-refill")));
    try {
      await service.updateItem({
        actor,
        collectionItemId: penItemId,
        customFinish: null,
        displayName: "Renamed pen",
        finishOptionId: null,
        installedRefillProductId: id("public-refill"),
      });
    } finally {
      await db
        .update(schema.product)
        .set({ isPrivate: false })
        .where(eq(schema.product.id, id("public-refill")));
    }
    expect(await service.getOwnedItem(actor, penItemId)).toMatchObject({
      displayName: "Renamed pen",
    });
  });

  it("finds and hides items whose product turned private after they were saved", async () => {
    const [publicCollection] = await db
      .insert(schema.userCollection)
      .values({
        isPrivate: false,
        name: "Shown",
        normalizedName: "shown",
        ownerId: viewerUserId,
      })
      .returning();
    if (!publicCollection) throw new Error("Collection missing.");
    const { spinnerItemId } = await addSpinner(
      "turned-private-spinner",
      undefined,
      { actor, collectionId: publicCollection.id },
    );
    const penItemId = await addPen("public-pen", "turned-private-refill");
    const { spinnerItemId: ownItemId } = await addSpinner(
      "own-pending-spinner",
    );
    const { spinnerItemId: shownItemId } = await addSpinner("public-spinner");
    await db
      .update(schema.collectionItem)
      .set({ approvalStatus: "approved" })
      .where(eq(schema.collectionItem.id, spinnerItemId));
    const lookup = {
      collectionId: publicCollection.id,
      collectionItemId: spinnerItemId,
      ownerUserId: viewerUserId,
    };
    const stranger = { clerkId: "user_stranger", role: "user" as const };
    /**
     * Lists the item IDs every public read returns for the spinner item.
     *
     * @returns Item IDs from the collection and product lists, anonymous and as a stranger.
     */
    const publicItemIds = async () =>
      [
        await service.listCollectionItems({ ...lookup, viewer: stranger }),
        await service.listProductItems(id("turned-private-spinner")),
        await service.listProductItems(id("turned-private-spinner"), stranger),
      ].map((items) => items.map((item) => item.collectionItemId));
    expect(await service.getPublicItem(lookup)).toMatchObject({
      name: "turned-private-spinner",
    });
    expect(await publicItemIds()).toEqual([
      [spinnerItemId],
      [spinnerItemId],
      [spinnerItemId],
    ]);

    await db
      .update(schema.product)
      .set({ isPrivate: true })
      .where(eq(schema.product.id, id("turned-private-spinner")));
    await db
      .update(schema.product)
      .set({ isPrivate: true })
      .where(eq(schema.product.id, id("turned-private-refill")));

    const query = readFileSync(
      fileURLToPath(
        new URL(
          "../../../../database/scripts/hidden-product-references.sql",
          import.meta.url,
        ),
      ),
      "utf8",
    );
    const { rows } = await client.query<{
      /** Item that points at the hidden product. */
      collection_item_id: number;
      /** Which product reference on the item is hidden. */
      kind: string;
    }>(query);
    const found = rows.map(({ collection_item_id, kind }) => ({
      collectionItemId: Number(collection_item_id),
      kind,
    }));
    expect(found).toContainEqual({
      collectionItemId: spinnerItemId,
      kind: "spinner",
    });
    expect(found).toContainEqual({
      collectionItemId: penItemId,
      kind: "installed_refill",
    });
    expect(found.map((row) => row.collectionItemId)).not.toContain(ownItemId);
    expect(found.map((row) => row.collectionItemId)).not.toContain(shownItemId);

    expect(await service.getPublicItem(lookup)).toBeNull();
    expect(
      await service.getPublicItem({ ...lookup, viewer: stranger }),
    ).toBeNull();
    expect(await publicItemIds()).toEqual([[], [], []]);
  });

  it("leaves Clerk IDs, file hashes, and storage providers out of item and product images", async () => {
    const { spinnerItemId } = await addSpinner("public-spinner");
    await db.insert(schema.productImage).values({
      contentType: "image/webp",
      fileName: "product.webp",
      objectPath: "products/public-spinner/product.webp",
      position: 0,
      productId: id("public-spinner"),
      sha256: "b".repeat(64),
      size: 10,
      uploadedByClerkId: "user_other",
      url: "https://cdn.example/product.webp",
    });
    await db.insert(schema.collectionItemImage).values({
      collectionItemId: spinnerItemId,
      contentType: "image/webp",
      fileName: "photo.webp",
      objectPath: `items/${spinnerItemId}/photo.webp`,
      position: 0,
      sha256: "a".repeat(64),
      size: 10,
      uploadedByClerkId: "user_staff",
      url: "https://cdn.example/photo.webp",
    });
    const item = await service.getOwnedItem(actor, spinnerItemId);
    expect(item?.images).toHaveLength(1);
    expect(item?.images[0]).not.toHaveProperty("uploadedByClerkId");
    expect(item?.images[0]).not.toHaveProperty("sha256");
    expect(item?.images[0]).not.toHaveProperty("storageProvider");
    expect(item?.productImages).toHaveLength(1);
    expect(item?.productImages[0]).not.toHaveProperty("ownerClerkId");
    expect(item?.productImages[0]).not.toHaveProperty("uploadedByClerkId");
  });

  it("keeps the saved finish when an edit leaves it out, and clears it with null", async () => {
    const finish = { colorEffectId: null, colorIds: [], finishIds: [finishId] };
    const { spinnerItemId, buttonItemId } = await service.addSpinner({
      actor,
      buttonCustomFinish: finish,
      buttonFinishOptionId: null,
      buttonMaterialAssignmentId: material("public-button"),
      buttonProductId: id("public-button"),
      collectionId,
      displayName: "Finished spinner",
      spinnerCustomFinish: finish,
      spinnerFinishOptionId: null,
      spinnerMaterialAssignmentId: material("public-spinner"),
      spinnerProductId: id("public-spinner"),
    });
    if (!buttonItemId) throw new Error("Button missing.");
    /**
     * Reads whether the spinner and its button still have a finish.
     *
     * @returns Whether each item has a finish.
     */
    const finishes = async () => ({
      button: Boolean(
        (await service.getOwnedItem(actor, buttonItemId))?.finishOption,
      ),
      spinner: Boolean(
        (await service.getOwnedItem(actor, spinnerItemId))?.finishOption,
      ),
    });
    expect(await finishes()).toEqual({ button: true, spinner: true });

    await service.updateItem({
      actor,
      collectionItemId: spinnerItemId,
      displayName: "Renamed spinner",
      installedButton: { collectionItemId: buttonItemId },
    });
    expect(await finishes()).toEqual({ button: true, spinner: true });

    await service.updateItem({
      actor,
      collectionItemId: spinnerItemId,
      customFinish: null,
      displayName: "Renamed spinner",
      finishOptionId: null,
      installedButton: {
        collectionItemId: buttonItemId,
        customFinish: null,
        finishOptionId: null,
      },
    });
    expect(await finishes()).toEqual({ button: false, spinner: false });
  });

  describe("addProduct", () => {
    const adder = { clerkId: "user_adder", role: "user" as const };
    let adderCollectionId = 0;

    /**
     * Adds a product through the shared create-item schema.
     *
     * @param input - Request fields that differ from a blank add.
     * @returns The add result.
     */
    const add = async (input: Record<string, unknown>) =>
      await service.addProduct({
        actor: adder,
        ...collectionAddSchema.parse({
          bearing: "",
          buttonCustomFinish: null,
          buttonFinishOptionId: null,
          buttonMaterialAssignmentId: null,
          buttonProductId: null,
          collectionId: adderCollectionId,
          confirmed: false,
          customFinish: null,
          description: "",
          finishOptionId: null,
          ...input,
        }),
      });

    /**
     * Builds the fields that add one fixture product.
     *
     * @param slug - Fixture slug.
     * @param productTypeSlug - Product type path to take.
     * @returns Product, material, and name fields.
     */
    const product = (slug: ProductSlug, productTypeSlug: string) => ({
      displayName: slug,
      materialAssignmentId: material(slug),
      productId: id(slug),
      productTypeSlug,
    });

    beforeAll(async () => {
      const [user] = await db
        .insert(schema.user)
        .values({ clerkId: adder.clerkId, username: "Adder" })
        .returning();
      if (!user) throw new Error("User missing.");
      const [collection] = await db
        .insert(schema.userCollection)
        .values({ name: "Adds", normalizedName: "adds", ownerId: user.id })
        .returning();
      if (!collection) throw new Error("Collection missing.");
      adderCollectionId = collection.id;
    });

    it.each([
      ["public-pen", "pen", {}],
      ["public-button", "spinner-button", {}],
      [
        "public-spinner",
        "spinner",
        {
          buttonMaterialAssignmentId: "public-button",
          buttonProductId: "public-button",
        },
      ],
      ["public-slider", "slider", {}],
    ] as const)("adds a %s through the %s path", async (slug, type, button) => {
      const result = await add({
        ...product(slug, type),
        confirmed: true,
        ...("buttonProductId" in button
          ? {
              buttonMaterialAssignmentId: material(button.buttonProductId),
              buttonProductId: id(button.buttonProductId),
            }
          : {}),
      });
      expect(result).toMatchObject({
        collectionId: adderCollectionId,
        status: "added",
      });
      if (result.status !== "added") return;
      const item = await service.getOwnedItem(adder, result.collectionItemId);
      expect(item?.productId).toBe(id(slug));
      if ("buttonProductId" in button)
        expect(item?.installedButtonId).toEqual(expect.any(Number));
    });

    it("asks before adding a product the user owns, then adds it when confirmed", async () => {
      const request = product("public-slider", "slider");
      await expect(add(request)).resolves.toEqual({
        duplicateCounts: { [id("public-slider")]: 1 },
        status: "duplicate",
      });
      await expect(add({ ...request, confirmed: true })).resolves.toMatchObject(
        { status: "added" },
      );
    });

    it("rejects an installed refill that is not a refill", async () => {
      const error = await add({
        ...product("public-pen", "pen"),
        confirmed: true,
        installedRefillProductId: id("public-spinner"),
      }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(CollectionRuleError);
      expect(error).toMatchObject({
        kind: "invalid",
        message: "Installed refill is invalid.",
      });
    });

    it("rejects an ownership period that overlaps another", async () => {
      const result = await add({
        ...product("public-pen", "pen"),
        confirmed: true,
        ownership: {
          effectiveStartDate: "2020-01-01",
          entryReason: "purchase",
        },
      });
      if (result.status !== "added") throw new Error("Pen missing.");
      const item = await service.getOwnedItem(adder, result.collectionItemId);
      const periodId = item?.ownershipPeriods?.[0]?.id;
      if (!periodId) throw new Error("Period missing.");
      /**
       * Saves one ownership period on the pen.
       *
       * @param ownership - Period fields to save.
       * @returns Completion after the save.
       */
      const save = async (ownership: Record<string, unknown>) =>
        await service.updateItem({
          actor: adder,
          collectionItemId: result.collectionItemId,
          displayName: "public-pen",
          ownership: {
            effectiveEndDate: null,
            effectiveStartDate: "2020-01-01",
            entryReason: "purchase",
            exitReason: null,
            periodId: null,
            ...ownership,
          },
        });
      await save({
        effectiveEndDate: "2021-01-01",
        exitReason: "trade",
        periodId,
      });
      await expect(save({ effectiveStartDate: "2020-06-01" })).rejects.toThrow(
        new CollectionRuleError(
          "conflict",
          "Ownership periods cannot overlap.",
        ),
      );
    });

    it("rejects a second collection with the same name", async () => {
      const error = await service
        .createCollection({
          actor: adder,
          description: null,
          isPrivate: false,
          name: "Adds",
        })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(CollectionRuleError);
      expect(error).toMatchObject({ kind: "conflict" });
    });

    it("keeps omitted collection fields on an edit", async () => {
      const created = await service.createCollection({
        actor: adder,
        description: "Saved description",
        isPrivate: true,
        name: "Keep",
        summary: "Saved summary",
      });
      const updated = await service.updateCollection({
        actor: adder,
        collectionId: created.id,
        name: "Kept",
      });
      expect(updated).toMatchObject({
        description: "Saved description",
        isPrivate: true,
        name: "Kept",
        summary: "Saved summary",
      });
    });

    it("asks for a collection when the user has two", async () => {
      await service.createCollection({
        actor: adder,
        description: null,
        isPrivate: false,
        name: "Second",
      });
      const error = await add({
        ...product("public-button", "spinner-button"),
        collectionId: null,
        confirmed: true,
      }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(CollectionRuleError);
      expect(error).toMatchObject({
        kind: "invalid",
        message: "Choose a collection.",
      });
    });
  });

  describe("name-only edits", () => {
    /** Owner details set on every item before it is renamed. */
    const details = {
      description: "Kept description",
      metadata: {
        notes: [
          {
            content: "Smooth and quiet",
            isPublic: false,
            name: "Feel",
            position: 0,
          },
        ],
        pricePaid: {
          amountMinor: 4500,
          currencyCode: "CAD" as const,
          isPublic: false,
        },
        statuses: {
          private: ["want_to_sell" as const],
          public: ["favorite" as const],
        },
      },
      serialNumber: "SN-1",
    };

    /**
     * Renames an item and returns it before and after, without its name.
     *
     * @param collectionItemId - Item to rename.
     * @returns The item before and after the rename.
     * @rejects When the item is missing.
     */
    const rename = async (collectionItemId: number) => {
      /**
       * Reads the item without its name.
       *
       * @returns The comparable item.
       * @rejects When the item is missing.
       */
      const read = async () => {
        const item = await service.getOwnedItem(actor, collectionItemId);
        if (!item) throw new Error("Item missing.");
        const { displayName, ...rest } = item;
        return { displayName, rest };
      };
      const before = await read();
      await service.updateItem({
        actor,
        collectionItemId,
        displayName: "Renamed",
      });
      return { after: await read(), before };
    };

    it.each([
      [
        "spinner with a button",
        async () => {
          const { spinnerItemId } = await addSpinner(
            "public-spinner",
            "public-button",
          );
          await service.updateItem({
            actor,
            bearing: "Ceramic",
            collectionItemId: spinnerItemId,
            displayName: "Spinner",
            ...details,
          });
          return spinnerItemId;
        },
      ],
      [
        "button",
        async () =>
          await service.addSpinnerButton({
            actor,
            collectionId,
            customFinish: null,
            finishOptionId: null,
            materialAssignmentId: material("public-button"),
            productId: id("public-button"),
            displayName: "Button",
            ...details,
          }),
      ],
      [
        "slider",
        async () =>
          await service.addSliderProduct({
            actor,
            collectionId,
            customFinish: null,
            finishOptionId: null,
            materialAssignmentId: material("public-slider"),
            productId: id("public-slider"),
            productTypeSlug: "slider",
            displayName: "Slider",
            ...details,
          }),
      ],
      [
        "pen with a refill",
        async () => {
          const penId = await addPen("public-pen", "public-refill");
          await service.updateItem({
            actor,
            collectionItemId: penId,
            displayName: "Pen",
            ...details,
          });
          return penId;
        },
      ],
    ])("keeps every other field on a %s", async (_name, create) => {
      const { after, before } = await rename(await create());
      expect(after.displayName).toBe("Renamed");
      expect(after.rest).toEqual(before.rest);
      expect(before.rest).toMatchObject({
        description: "Kept description",
        serialNumber: "SN-1",
      });
    });

    it("keeps an inherited name when an edit leaves the name out", async () => {
      const { buttonItemId } = await addSpinner(
        "public-spinner",
        "public-button",
      );
      if (!buttonItemId) throw new Error("Button missing.");
      await service.updateItem({
        actor,
        collectionItemId: buttonItemId,
        description: "Edited",
      });
      const [row] = await db
        .select({ displayName: schema.collectionItem.displayName })
        .from(schema.collectionItem)
        .where(eq(schema.collectionItem.id, buttonItemId));
      expect(row?.displayName).toBeNull();
    });

    it("undoes a sale from metadata alone", async () => {
      const itemId = await service.addSpinnerButton({
        actor,
        collectionId,
        customFinish: null,
        displayName: "Sold button",
        finishOptionId: null,
        materialAssignmentId: material("public-button"),
        productId: id("public-button"),
      });
      const statuses = { private: [], public: [] };
      await service.updateItem({
        actor,
        collectionItemId: itemId,
        metadata: {
          priceSold: { amountMinor: 900, currencyCode: "CAD" },
          saleDate: new Date().toISOString().slice(0, 10),
          statuses: { private: ["sold"], public: [] },
        },
      });
      expect(
        (await service.getOwnedItem(actor, itemId))?.ownershipPeriods?.at(-1)
          ?.exitReason,
      ).toBe("sale");
      await service.updateItem({
        actor,
        collectionItemId: itemId,
        metadata: { statuses },
      });
      const reopened = await service.getOwnedItem(actor, itemId);
      expect(reopened?.ownershipPeriods?.at(-1)).toMatchObject({
        effectiveEndDate: null,
        exitReason: null,
      });
      expect(reopened?.metadata?.statuses).toEqual(statuses);
    });

    it("treats an unchanged privacy on an installed button as no change", async () => {
      const { buttonItemId } = await addSpinner(
        "public-spinner",
        "public-button",
      );
      if (!buttonItemId) throw new Error("Button missing.");
      const saved = await service.getOwnedItem(actor, buttonItemId);
      await expect(
        service.updateItem({
          actor,
          collectionItemId: buttonItemId,
          displayName: "Installed",
          isPrivate: saved?.savedIsPrivate ?? false,
        }),
      ).resolves.toBeUndefined();
      await expect(
        service.updateItem({
          actor,
          collectionItemId: buttonItemId,
          displayName: "Installed",
          isPrivate: !(saved?.savedIsPrivate ?? false),
        }),
      ).rejects.toThrow();
    });
  });
});
