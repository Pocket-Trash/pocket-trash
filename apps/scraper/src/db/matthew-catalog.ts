import { type Database, schema } from "@package/database";
import { and, desc, eq } from "drizzle-orm";
import {
  type MatthewItem,
  matthewItemSchema,
} from "../matthew-martin/schema.js";

/** Transaction boundary used to atomically append one family's observations. */
type CatalogTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
/** Canonical body materials explicitly recognized by the source normalizer. */
const materialNames: Record<string, string> = {
  titanium: "Titanium",
  zirconium: "Zirconium",
  copper: "Copper",
  bronze: "Bronze",
  mokume: "Mokume",
  peek: "PEEK",
  "stainless-steel": "Stainless steel",
  ebonite: "Ebonite",
};
/** Independent finishes explicitly recognized by the source normalizer. */
const finishNames: Record<string, string> = {
  satin: "Satin",
  blasted: "Blasted",
  anodized: "Anodized",
  flamed: "Flamed",
  polished: "Polished",
  brushed: "Brushed",
};
/** Independent patterns explicitly recognized by the source normalizer. */
const patternNames: Record<string, string> = {
  grooved: "Grooved",
  swirl: "Swirl",
  dimple: "Dimple",
  bark: "Bark",
};
/** Fallback display swatches used only when an observed canonical color is absent. */
const colorValues: Record<string, [string, string]> = {
  pink: ["Pink", "#ec4899"],
  purple: ["Purple", "#a855f7"],
  bronze: ["Bronze", "#cd7f32"],
  gold: ["Gold", "#eab308"],
  green: ["Green", "#22c55e"],
  blue: ["Blue", "#3b82f6"],
  "light-blue": ["Light blue", "#7dd3fc"],
  "dark-blue": ["Dark blue", "#1e3a8a"],
};

/** Applied or read-only result without numbered products or appearance bundles. */
export type MatthewCatalogResult = {
  /** Whether this operation creates the unnumbered family. */
  created: boolean;
  /** Whether an existing family gained supported catalog data. */
  updated: boolean;
  /** Whether all writes were suppressed. */
  dryRun: boolean;
  /** Resolved unnumbered product identifier, absent for an uncreated dry-run family. */
  productId: number | null;
  /** Preserved live or archived source listing, absent in dry runs. */
  listingId: number | null;
  /** Known source images requiring upload; always empty during dry runs. */
  imageCandidates: (MatthewItem["images"][number] & {
    /** Preserved source listing. */
    listingId: number;
    /** Unnumbered family product. */
    productId: number;
  })[];
  /** Unsupported source terms retained for review rather than invented taxonomy. */
  unmappedTerms: string[];
};

/** Appends supported observations without changing authored family metadata or removing sold appearances.
 * @param db - Canonical database, never a scraper staging database.
 * @param observation - Validated public source observation.
 * @param options - Read-only dry-run control.
 * @returns Stable family/listing identity and pending source images.
 * @rejects When taxonomy is unavailable, source identity conflicts, or persistence fails.
 */
export async function syncCanonicalMatthewPen(
  db: Database,
  observation: MatthewItem,
  options: {
    /** Suppress catalog writes and image jobs. */ dryRun?: boolean;
  } = {},
): Promise<MatthewCatalogResult> {
  const item = matthewItemSchema.parse(observation);
  const unknown = [
    ...new Set([
      ...item.unmappedTerms,
      ...item.materials.filter((slug) => !Object.hasOwn(materialNames, slug)),
      ...item.finishes.filter((slug) => !Object.hasOwn(finishNames, slug)),
      ...item.colors.filter((slug) => !Object.hasOwn(colorValues, slug)),
      ...item.patterns.filter((slug) => !Object.hasOwn(patternNames, slug)),
    ]),
  ];
  if (options.dryRun) {
    const [product] = await db
      .select({ id: schema.product.id })
      .from(schema.product)
      .innerJoin(schema.maker, eq(schema.product.makerId, schema.maker.id))
      .innerJoin(
        schema.productType,
        eq(schema.product.productTypeId, schema.productType.id),
      )
      .where(
        and(
          eq(schema.maker.slug, "matthew-martin"),
          eq(schema.productType.slug, "fountain-pen"),
          eq(schema.product.slug, item.family),
        ),
      )
      .limit(1);
    return {
      created: !product,
      updated: false,
      dryRun: true,
      productId: product?.id ?? null,
      listingId: null,
      imageCandidates: [],
      unmappedTerms: unknown,
    };
  }
  return await db.transaction(async (tx) => {
    const [type] = await tx
      .select({ id: schema.productType.id })
      .from(schema.productType)
      .where(eq(schema.productType.slug, "fountain-pen"))
      .limit(1);
    if (!type)
      throw new Error(
        "Fountain-pen product type must be seeded before Matthew synchronization.",
      );
    await tx
      .insert(schema.maker)
      .values({
        name: "Matthew Martin",
        slug: "matthew-martin",
        rootUrl: "https://www.matthewmartinmakes.com",
      })
      .onConflictDoNothing();
    const [maker] = await tx
      .select({ id: schema.maker.id })
      .from(schema.maker)
      .where(eq(schema.maker.slug, "matthew-martin"))
      .for("update");
    if (!maker)
      throw new Error("Matthew Martin maker identity is unavailable.");
    // The maker lock serializes family creation; the product lock also coordinates image appends.
    let [product] = await tx
      .select({ id: schema.product.id, makerId: schema.product.makerId })
      .from(schema.product)
      .where(
        and(
          eq(schema.product.productTypeId, type.id),
          eq(schema.product.slug, item.family),
        ),
      )
      .for("update");
    if (product && product.makerId !== maker.id)
      throw new Error("Matthew family slug belongs to another maker.");
    const created = !product;
    if (!product)
      [product] = await tx
        .insert(schema.product)
        .values({
          name: item.family === "shonk" ? "Shonk" : item.family.toUpperCase(),
          slug: item.family,
          makerId: maker.id,
          productTypeId: type.id,
        })
        .returning({ id: schema.product.id, makerId: schema.product.makerId });
    if (!product) throw new Error("Failed to create Matthew family.");
    const productId = product.id;
    // A reused source ID must never move an observation between catalog families.
    const previousOwners = await tx
      .select({ productId: schema.productSourceListing.productId })
      .from(schema.catalogSourceListing)
      .innerJoin(
        schema.productSourceListing,
        eq(
          schema.productSourceListing.listingId,
          schema.catalogSourceListing.id,
        ),
      )
      .where(
        and(
          eq(schema.catalogSourceListing.makerId, maker.id),
          eq(schema.catalogSourceListing.sourceSystem, "squarespace"),
          eq(schema.catalogSourceListing.sourceRecordId, item.sourceId),
        ),
      );
    if (previousOwners.some((owner) => owner.productId !== productId))
      throw new Error(
        "Matthew source identity already belongs to another family.",
      );
    let changed = false;
    const listingUrl = item.archiveUrl ?? item.productUrl;
    const insertedListings = await tx
      .insert(schema.catalogSourceListing)
      .values({
        makerId: maker.id,
        sourceSystem: "squarespace",
        sourceRecordId: item.sourceId,
        listingUrl,
        sourceHandle: new URL(item.productUrl).pathname,
      })
      .onConflictDoNothing()
      .returning({ id: schema.catalogSourceListing.id });
    const [listing] = await tx
      .select({ id: schema.catalogSourceListing.id })
      .from(schema.catalogSourceListing)
      .where(
        and(
          eq(schema.catalogSourceListing.makerId, maker.id),
          eq(schema.catalogSourceListing.sourceSystem, "squarespace"),
          eq(schema.catalogSourceListing.sourceRecordId, item.sourceId),
          eq(schema.catalogSourceListing.listingUrl, listingUrl),
        ),
      )
      .limit(1);
    if (!listing) throw new Error("Failed to preserve Matthew source listing.");
    const mapping = await tx
      .insert(schema.productSourceListing)
      .values({ listingId: listing.id, productId })
      .onConflictDoNothing()
      .returning();
    changed ||= insertedListings.length > 0 || mapping.length > 0;
    const [detail] = await tx
      .select({ id: schema.productDetailFountainPen.id })
      .from(schema.productDetailFountainPen)
      .where(eq(schema.productDetailFountainPen.id, productId))
      .limit(1);
    if (!detail) {
      const connectorFamilyId = item.connectorFamily
        ? await ensureLookup(
            tx,
            schema.fountainPenConnectorFamily,
            item.connectorFamily,
            "International",
          )
        : null;
      await tx.insert(schema.productDetailFountainPen).values({
        id: productId,
        connectorFamilyId,
        cartridgeConverterLength: item.cartridgeConverterLength,
      });
      if (item.connectorFamily) {
        const mechanismId = await ensureLookup(
          tx,
          schema.fountainPenFillingMechanism,
          "cartridge-converter",
          "Cartridge/converter",
        );
        await tx
          .insert(schema.fountainPenFillingMechanismAssignment)
          .values({ penProductId: productId, mechanismId })
          .onConflictDoNothing();
      }
      changed = true;
    }
    for (const slug of new Set(item.materials)) {
      const name = materialNames[slug];
      if (!name) continue;
      const materialId = await ensureLookup(tx, schema.material, slug, name);
      const assignments = await tx
        .select({ id: schema.productMaterial.id })
        .from(schema.productMaterial)
        .where(eq(schema.productMaterial.productId, productId));
      let present = false;
      for (const assignment of assignments) {
        const parts = await tx
          .select({
            materialId: schema.productMaterialComponent.materialId,
            specificId: schema.productMaterialComponent.materialSpecificId,
          })
          .from(schema.productMaterialComponent)
          .where(
            eq(
              schema.productMaterialComponent.productMaterialId,
              assignment.id,
            ),
          );
        if (
          parts.length === 1 &&
          parts[0]?.materialId === materialId &&
          parts[0].specificId === null
        )
          present = true;
      }
      if (!present) {
        const [assignment] = await tx
          .insert(schema.productMaterial)
          .values({ productId })
          .returning({ id: schema.productMaterial.id });
        if (!assignment) throw new Error("Failed to append Matthew material.");
        await tx
          .insert(schema.productMaterialComponent)
          .values({ productMaterialId: assignment.id, materialId });
        changed = true;
      }
    }
    const wanted: {
      /** Independent surface finish. */
      finishId?: number;
      /** Independent body color. */
      colorId?: number;
      /** Independent body pattern. */
      patternId?: number;
    }[] = [];
    for (const slug of new Set(item.finishes))
      if (finishNames[slug])
        wanted.push({
          finishId: await ensureLookup(
            tx,
            schema.finish,
            slug,
            finishNames[slug],
          ),
        });
    for (const slug of new Set(item.patterns))
      if (patternNames[slug])
        wanted.push({
          patternId: await ensureLookup(
            tx,
            schema.pattern,
            slug,
            patternNames[slug],
          ),
        });
    for (const slug of new Set(item.colors)) {
      const value = colorValues[slug];
      if (!value) continue;
      await tx
        .insert(schema.color)
        .values({ slug, name: value[0], hex: value[1] })
        .onConflictDoNothing();
      const [color] = await tx
        .select({ id: schema.color.id })
        .from(schema.color)
        .where(eq(schema.color.slug, slug))
        .limit(1);
      if (!color)
        throw new Error(
          "Observed Matthew color conflicts with canonical taxonomy.",
        );
      wanted.push({ colorId: color.id });
    }
    const options = await tx
      .select()
      .from(schema.finishOption)
      .where(eq(schema.finishOption.productId, productId));
    const signatures = new Set<string>();
    for (const option of options) {
      if (option.colorEffectId !== null) continue;
      const finishes = await tx
        .select({ id: schema.finishOptionFinish.finishId })
        .from(schema.finishOptionFinish)
        .where(eq(schema.finishOptionFinish.finishOptionId, option.id));
      const colors = await tx
        .select({ id: schema.finishOptionColor.colorId })
        .from(schema.finishOptionColor)
        .where(eq(schema.finishOptionColor.finishOptionId, option.id));
      if (
        finishes.length + colors.length + Number(option.patternId !== null) !==
        1
      )
        continue;
      signatures.add(
        JSON.stringify({
          ...(finishes[0] ? { finishId: finishes[0].id } : {}),
          ...(colors[0] ? { colorId: colors[0].id } : {}),
          ...(option.patternId !== null ? { patternId: option.patternId } : {}),
        }),
      );
    }
    let position =
      Math.max(-1, ...options.map((option) => option.position)) + 1;
    for (const appearance of wanted) {
      const key = JSON.stringify(appearance);
      if (signatures.has(key)) continue;
      const [option] = await tx
        .insert(schema.finishOption)
        .values({
          productId,
          position: position++,
          patternId: appearance.patternId,
        })
        .returning({ id: schema.finishOption.id });
      if (!option) throw new Error("Failed to append Matthew appearance.");
      if (appearance.finishId)
        await tx.insert(schema.finishOptionFinish).values({
          finishOptionId: option.id,
          finishId: appearance.finishId,
          position: 0,
        });
      if (appearance.colorId)
        await tx.insert(schema.finishOptionColor).values({
          finishOptionId: option.id,
          colorId: appearance.colorId,
          position: 0,
        });
      signatures.add(key);
      changed = true;
    }
    const links = await tx
      .select({
        url: schema.productLink.url,
        position: schema.productLink.position,
      })
      .from(schema.productLink)
      .where(eq(schema.productLink.productId, productId))
      .orderBy(desc(schema.productLink.position));
    if (!links.some((link) => link.url === item.productUrl)) {
      await tx.insert(schema.productLink).values({
        productId,
        position: (links[0]?.position ?? -1) + 1,
        url: item.productUrl,
      });
      changed = true;
    }
    if (!created && changed)
      await tx
        .update(schema.product)
        .set({ updatedAt: new Date() })
        .where(eq(schema.product.id, productId));
    const existingImages = await tx
      .select({
        sourceImageId: schema.catalogSourceImage.sourceImageId,
        sourceUrl: schema.catalogSourceImage.sourceUrl,
      })
      .from(schema.catalogSourceImage)
      .where(eq(schema.catalogSourceImage.listingId, listing.id));
    return {
      created,
      updated: !created && changed,
      dryRun: false,
      productId,
      listingId: listing.id,
      imageCandidates: item.images
        .filter(
          (image) =>
            !existingImages.some(
              (existing) =>
                existing.sourceImageId === image.sourceImageId &&
                existing.sourceUrl === image.sourceUrl,
            ),
        )
        .map((image) => ({ ...image, listingId: listing.id, productId })),
      unmappedTerms: unknown,
    };
  });
}

/** Creates only a reviewed observed lookup, preserving existing authored values.
 * @param tx - Atomic family transaction.
 * @param table - Allowlisted canonical lookup table.
 * @param slug - Known source taxonomy identifier.
 * @param name - Reviewed display fallback for a missing row.
 * @returns Existing or newly created canonical identifier.
 * @rejects When another canonical row conflicts with the known slug or name.
 */
async function ensureLookup(
  tx: CatalogTransaction,
  table:
    | typeof schema.material
    | typeof schema.finish
    | typeof schema.pattern
    | typeof schema.fountainPenConnectorFamily
    | typeof schema.fountainPenFillingMechanism,
  slug: string,
  name: string,
): Promise<number> {
  await tx.insert(table).values({ name, slug }).onConflictDoNothing();
  const [row] = await tx
    .select({ id: table.id })
    .from(table)
    .where(eq(table.slug, slug))
    .limit(1);
  if (!row)
    throw new Error(
      "Observed Matthew lookup conflicts with canonical taxonomy.",
    );
  return row.id;
}
