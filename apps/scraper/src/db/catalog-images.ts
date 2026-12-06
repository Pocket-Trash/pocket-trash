import { type Database, schema } from "@package/database";
import { and, desc, eq } from "drizzle-orm";
/** Uploaded image metadata required by canonical product-image persistence. */
export type CanonicalCatalogUploadedImage = {
  /** Normalized image media type. */
  contentType: string;
  /** Original or generated file name. */
  fileName: string;
  /** Canonical Bunny object path. */
  objectPath: string;
  /** Source image position. */
  position: number;
  /** Exact encoded-byte SHA-256 digest. */
  sha256: string;
  /** Exact encoded byte count. */
  size: number;
  /** Stable source image identifier. */
  sourceImageId: string;
  /** Original source image URL. */
  sourceUrl: string;
  /** Public delivery URL. */
  url: string;
};

/**
 * Attaches one already-uploaded catalog image to its canonical product/listing.
 *
 * @param db - Canonical application database.
 * @param input - Stable source identity and uploaded-object metadata.
 * @returns Whether a product image or source mapping changed.
 * @rejects When ownership validation or canonical persistence fails.
 */
export async function syncCanonicalCatalogImage(
  db: Database,
  input: {
    /** Canonical source-listing identifier. */
    listingId: number;
    /** Canonical product identifier. */
    productId: number;
    /** Uploaded object and stable source-image metadata. */
    uploaded: CanonicalCatalogUploadedImage;
    /** Append new images after existing authored and sold-listing images. */
    append?: boolean;
  },
): Promise<{
  /** Whether the product image or source mapping changed. */
  changed: boolean;
  /** Canonical product-image identifier. */
  productImageId: number;
}> {
  return await db.transaction(async (tx) => {
    await tx
      .select({ id: schema.product.id })
      .from(schema.product)
      .where(eq(schema.product.id, input.productId))
      .for("update");
    const [mapping] = await tx
      .select({
        productId: schema.productSourceListing.productId,
      })
      .from(schema.productSourceListing)
      .where(
        and(
          eq(schema.productSourceListing.listingId, input.listingId),
          eq(schema.productSourceListing.productId, input.productId),
        ),
      )
      .limit(1);
    if (!mapping)
      throw new Error("Catalog source listing no longer owns product.");

    const [existingImage] = await tx
      .select({ id: schema.productImage.id })
      .from(schema.productImage)
      .where(
        and(
          eq(schema.productImage.productId, input.productId),
          eq(schema.productImage.sha256, input.uploaded.sha256),
        ),
      )
      .limit(1);
    const [lastImage] = input.append
      ? await tx
          .select({ position: schema.productImage.position })
          .from(schema.productImage)
          .where(eq(schema.productImage.productId, input.productId))
          .orderBy(desc(schema.productImage.position))
          .limit(1)
      : [];
    const position = input.append
      ? (lastImage?.position ?? -1) + 1
      : input.uploaded.position;
    const [productImage] = existingImage
      ? [existingImage]
      : await tx
          .insert(schema.productImage)
          .values({
            contentType: input.uploaded.contentType,
            fileName: input.uploaded.fileName,
            objectPath: input.uploaded.objectPath,
            position,
            productId: input.productId,
            sha256: input.uploaded.sha256,
            size: input.uploaded.size,
            storageOwned: true,
            storageProvider: "bunny",
            url: input.uploaded.url,
          })
          .returning({ id: schema.productImage.id });
    if (!productImage)
      throw new Error("Failed to create catalog product image.");

    const [sourceImage] = await tx
      .select({
        id: schema.catalogSourceImage.id,
        position: schema.catalogSourceImage.position,
        productImageId: schema.catalogSourceImage.productImageId,
        sourceHash: schema.catalogSourceImage.sourceHash,
        sourceUrl: schema.catalogSourceImage.sourceUrl,
      })
      .from(schema.catalogSourceImage)
      .where(
        and(
          eq(schema.catalogSourceImage.listingId, input.listingId),
          eq(
            schema.catalogSourceImage.sourceImageId,
            input.uploaded.sourceImageId,
          ),
        ),
      )
      .limit(1);
    const mappingChanged =
      sourceImage?.productImageId !== productImage.id ||
      sourceImage?.sourceHash !== input.uploaded.sha256 ||
      sourceImage?.sourceUrl !== input.uploaded.sourceUrl ||
      sourceImage?.position !== input.uploaded.position;

    const [sameContent] = await tx
      .select({ id: schema.catalogSourceImage.id })
      .from(schema.catalogSourceImage)
      .where(
        and(
          eq(schema.catalogSourceImage.listingId, input.listingId),
          eq(schema.catalogSourceImage.productImageId, productImage.id),
        ),
      )
      .limit(1);
    // One listing maps a byte-identical photo once; preserve earlier identities if two photos converge.
    if (sameContent && sameContent.id !== sourceImage?.id)
      return { changed: !existingImage, productImageId: productImage.id };
    if (!sourceImage) {
      await tx.insert(schema.catalogSourceImage).values({
        listingId: input.listingId,
        position: input.uploaded.position,
        productImageId: productImage.id,
        sourceHash: input.uploaded.sha256,
        sourceImageId: input.uploaded.sourceImageId,
        sourceUrl: input.uploaded.sourceUrl,
      });
    } else if (mappingChanged) {
      await tx
        .update(schema.catalogSourceImage)
        .set({
          position: input.uploaded.position,
          productImageId: productImage.id,
          sourceHash: input.uploaded.sha256,
          sourceUrl: input.uploaded.sourceUrl,
          updatedAt: new Date(),
        })
        .where(eq(schema.catalogSourceImage.id, sourceImage.id));
    }

    return {
      changed: !existingImage || mappingChanged,
      productImageId: productImage.id,
    };
  });
}
