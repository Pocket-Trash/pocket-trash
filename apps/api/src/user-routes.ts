import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Logger } from "@package/logger";
import {
  type CatalogImage,
  type CatalogProduct,
  type CatalogService,
  type CollectionsService,
  type FeedbackService,
  type NotificationsService,
  type ResourcesService,
  type SearchService,
  signImages,
  type TrendsService,
  type UploadActor,
  type UserCollectionItem,
  type UserCollectionSummary,
  type UserSettingsService,
  type UsersService,
} from "@package/services";
import {
  SEARCH_QUERY_MAX_LENGTH,
  SEARCH_QUERY_MIN_LENGTH,
} from "@package/services/search-limits";
import type { Context, MiddlewareHandler, TypedResponse } from "hono";
import { routePath } from "hono/route";
import type { ApiEnv, UserLimit, UserLimiter } from "./app.js";

/** Service operations the user routes read and write through. */
export type UserServices = {
  /** Catalog lookups and product detail. */
  catalog: Pick<
    CatalogService,
    | "countProductsCreatedSince"
    | "createProduct"
    | "deleteProduct"
    | "findSimilarProducts"
    | "getProduct"
    | "getPublicMakerDetail"
    | "getPublicMaterial"
    | "listColorEffects"
    | "listColors"
    | "listFinishes"
    | "listFountainPenOptions"
    | "listImageTrash"
    | "listMakers"
    | "listMaterialSpecifics"
    | "listMaterials"
    | "listMechanisms"
    | "listPatterns"
    | "listProducts"
    | "listProductTypes"
    | "listPublicProductTypeTrends"
    | "listPublicMakerPins"
    | "listPublicMakers"
    | "listPublicMaterials"
    | "listRefillCompatibilityGroups"
    | "listSliderMagnetPresets"
    | "listSlugs"
    | "listTerminologyAliases"
    | "restoreImage"
    | "searchProducts"
    | "selectCollectionCover"
    | "setVisibility"
    | "softDeleteImage"
    | "updateProduct"
  >;
  /** Owner-scoped collection reads and writes. */
  collections: Pick<
    CollectionsService,
    | "addProduct"
    | "createCollection"
    | "deleteCollection"
    | "deleteItem"
    | "updateCollection"
    | "updateItem"
    | "getDeletionContext"
    | "getOwnedCollection"
    | "getOwnedItem"
    | "getPublicCollection"
    | "getPublicItem"
    | "listCollectionItems"
    | "listOwned"
    | "listOwnedCollections"
    | "listOwnedStatusItems"
    | "listOwners"
    | "listProductItems"
    | "listPublicStatusItems"
  >;
  /** Privacy-filtered public trends and the user's own trends. */
  trends: Pick<
    TrendsService,
    | "getPublicActivityTrends"
    | "getPublicCatalogMaterialTrends"
    | "getPublicCollectionItemTrends"
    | "getPublicCollectionLifecycleTrends"
    | "getPublicCollectionMakerProductTrends"
    | "getPublicCollectionMaterialTrends"
    | "getPublicCollectionStatusTrends"
    | "getPublicPartAccessoryTrends"
    | "getPublicPenRefillTrends"
    | "getPublicSliderTrends"
    | "getPublicSpinnerTrends"
    | "getUserActivityTrends"
    | "getUserCollectionHistoryTrends"
    | "refreshPublicCollectionItemTrends"
  >;
  /** The signed-in user's own notifications. */
  notifications: Pick<
    NotificationsService,
    "countUnreadForClerkId" | "listForClerkId" | "markReadForClerkId"
  >;
  /** The signed-in user's own preferences. */
  userSettings: Pick<UserSettingsService, "getByClerkId" | "patchForClerkId">;
  /** Feedback lists, submission, and votes for the signed-in user. */
  feedback: Pick<
    FeedbackService,
    | "findDuplicates"
    | "listActive"
    | "listCompleted"
    | "listMine"
    | "submit"
    | "toggleVote"
  >;
  /** Site search over public records. */
  search: Pick<SearchService, "search">;
  /** Public profile lookup by username. */
  users: Pick<UsersService, "getPublicByUsername">;
  /** Resources; needs upload storage, so the worker builds it on first use. */
  resources: Pick<
    ResourcesService,
    | "addVersion"
    | "create"
    | "downloadFile"
    | "downloadVersion"
    | "getDetail"
    | "listCategories"
    | "listDirectory"
    | "listOwnerTrash"
    | "restore"
    | "setVisibility"
    | "softDelete"
    | "update"
  >;
  /**
   * Signs one image object path for delivery. Leave it out to return stored URLs.
   *
   * @param objectPath - Stored image object path.
   * @returns Signed URL for the object.
   */
  signImageUrl?(objectPath: string): Promise<string>;
};

/** Authentication, logging, and services for the user routes. */
export type UserRuntime = {
  /**
   * Authenticates a request, counts it against a per-user limit, and checks the account is active.
   *
   * @param request - Incoming request.
   * @param limit - Per-user limit for the route.
   * @returns The actor, `null` for a rejected credential, origin, or account, `"rate_limited"`, or `"clerk_busy"` when API key verification is throttled.
   * @rejects When authentication infrastructure fails.
   */
  authenticate(
    request: Request,
    limit?: UserLimit,
  ): Promise<UploadActor | "rate_limited" | "clerk_busy" | null>;
  /**
   * Releases request-scoped resources such as the database pool.
   *
   * @returns Completion after the resources close.
   */
  close?(): Promise<void>;
  /** Request logger flushed after each response. */
  logger?: Logger;
  /** Services the routes call. */
  services: UserServices;
};

/**
 * Resolves the user runtime for a request context.
 *
 * @param context - Request context.
 * @returns The user runtime.
 */
export type ResolveUserRuntime = (
  context: Context<ApiEnv>,
) => Promise<UserRuntime>;

/** Shared response for an error code. */
export const ErrorSchema = z
  .object({
    error: z.string(),
    fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
    message: z.string().optional(),
  })
  .openapi("UserApiError");

/** A delivered image. Signed URLs expire after 120 seconds. */
export const ImageSchema = z
  .object({
    contentType: z.string(),
    createdAt: z.iso.datetime(),
    fileName: z.string(),
    id: z.number().int(),
    position: z.number().int(),
    size: z.number().int(),
    url: z.string().openapi({
      description:
        "Signed URL that expires after 120 seconds. Fetch the image at once, or read the record again.",
    }),
  })
  .openapi("Image");

/** A named catalog lookup value. */
const LookupSchema = z
  .object({ id: z.number().int(), name: z.string(), slug: z.string() })
  .openapi("Lookup");

/** A catalog value object passed through as stored; it carries no account data. */
const DetailSchema = z.record(z.string(), z.unknown());

/** A money amount in minor units. */
const MoneySchema = z.object({
  amountMinor: z.number().int(),
  currencyCode: z.string(),
});

/** A collection the user owns. */
export const CollectionSchema = z
  .object({
    coverImage: ImageSchema.nullable(),
    createdAt: z.iso.datetime(),
    description: z.string().nullable(),
    id: z.number().int(),
    isAdminPrivate: z.boolean(),
    isPrivate: z.boolean(),
    itemCount: z.number().int().openapi({
      description:
        "Items currently owned. Sold, gifted, and lost items are not counted.",
    }),
    name: z.string(),
    summary: z.string().nullable(),
    updatedAt: z.iso.datetime(),
  })
  .openapi("Collection");

/** One ownership period of an item. */
const OwnershipPeriodSchema = z.object({
  effectiveEndDate: z.string().nullable(),
  effectiveStartDate: z.string().nullable().openapi({
    description: "`null` when the start date was not recorded.",
  }),
  entryReason: z.string(),
  exitReason: z.string().nullable(),
  id: z.number().int(),
  pricePaid: MoneySchema.nullable(),
  priceSold: MoneySchema.nullable(),
});

/** An item the user owns. */
export const CollectionItemSchema = z
  .object({
    approvalStatus: z.string(),
    bearing: z.string().nullable(),
    bearingOverride: z.string().nullable().openapi({
      description: "The user's own bearing; `null` inherits the product's.",
    }),
    collectionId: z.number().int(),
    collectionItemId: z.number().int(),
    collectionName: z.string(),
    current: z.boolean().openapi({
      description:
        "Whether the user still owns the item. `false` for sold, gifted, lost, and other departed items.",
    }),
    customizedPenPartCollectionItemIds: z.array(z.number().int()),
    description: z.string().nullable(),
    descriptionOverride: z.string().nullable().openapi({
      description: "The user's own description; `null` inherits the product's.",
    }),
    displayName: z.string(),
    effectiveSliderSetup: DetailSchema.nullable(),
    finishOption: DetailSchema.nullable(),
    finishOptionId: z.number().int().nullable().openapi({
      description:
        "The product finish option to send back when editing. `null` for no finish or a custom one.",
    }),
    fountainPen: DetailSchema.nullable(),
    images: z.array(ImageSchema),
    installedButtonId: z.number().int().nullable(),
    installedInsertId: z.number().int().nullable(),
    installedOnSliderId: z.number().int().nullable(),
    installedPenActuations: z.array(DetailSchema),
    installedPenPartCollectionItemIds: z.array(z.number().int()),
    installedPlateId: z.number().int().nullable(),
    installedRefillOfferingId: z.number().int().nullable(),
    installedRefillProductId: z.number().int().nullable(),
    isAdminPrivate: z.boolean(),
    isPrivate: z.boolean().openapi({
      description:
        "Effective privacy, including privacy inherited from a parent.",
    }),
    magnetConfiguration: DetailSchema.nullable(),
    maker: LookupSchema,
    materials: z.array(DetailSchema),
    nib: DetailSchema.nullable(),
    notes: z.array(
      z.object({
        content: z.string(),
        id: z.string(),
        isPublic: z.boolean(),
        name: z.string(),
        position: z.number().int(),
      }),
    ),
    ownershipPeriods: z.array(OwnershipPeriodSchema),
    pricePaid: MoneySchema.extend({ isPublic: z.boolean() }).nullable(),
    priceSold: MoneySchema.nullable(),
    product: LookupSchema,
    productImages: z.array(ImageSchema),
    productType: LookupSchema,
    savedIsPrivate: z.boolean().openapi({
      description: "The item's own privacy setting.",
    }),
    serialNumber: z.string().nullable(),
    statuses: z.object({
      private: z.array(z.string()),
      public: z.array(z.string()),
    }),
  })
  .openapi("CollectionItem");

/** One item in the status list, including sold, gifted, and lost items. */
export const StatusItemSchema = z
  .object({
    collectionId: z.number().int(),
    collectionItemId: z.number().int(),
    current: z.boolean().openapi({
      description: "Whether the user still owns the item.",
    }),
    name: z.string(),
    productId: z.number().int(),
    statuses: z.array(z.string()),
  })
  .openapi("CollectionItemStatus");

/** Catalog product detail. */
export const ProductSchema = z
  .object({
    actuatedMechanisms: z.array(DetailSchema).openapi({
      description:
        "Pen mechanisms this part operates; send their IDs as `actuatedMechanismProductIds` when editing.",
    }),
    actuatingParts: z.array(DetailSchema).openapi({
      description:
        "Pen parts that operate this mechanism; send their IDs as `actuatingPartProductIds` when editing.",
    }),
    aliases: z.array(z.string()),
    approvalStatus: z.string(),
    bearing: z.string().nullable(),
    buttonDiameter: DetailSchema.nullable(),
    clickCount: z.number().int().nullable(),
    compatibleButton: z
      .object({ id: z.number().int(), name: z.string().nullable() })
      .nullable(),
    compatibleParts: z.array(DetailSchema),
    compatiblePens: z.array(DetailSchema),
    createdAt: z.iso.datetime(),
    description: z.string().nullable(),
    diameter: DetailSchema.nullable(),
    finishOptions: z.array(DetailSchema),
    fountainPen: DetailSchema.nullable(),
    id: z.number().int(),
    images: z.array(ImageSchema),
    includedInsert: DetailSchema.nullable(),
    includedPlate: DetailSchema.nullable(),
    interchangeableParts: DetailSchema.nullable().openapi({
      description: "Which Pen parts swap without changes; Pens only.",
    }),
    isPrivate: z.boolean(),
    length: DetailSchema.nullable(),
    magnetConfiguration: DetailSchema.nullable().openapi({
      description:
        "A slider's default magnet configuration. Send it back when editing a slider, or the edit clears it.",
    }),
    magnetLayout: z.string().nullable(),
    maker: LookupSchema,
    mechanismId: z.number().int().nullable().openapi({
      description: "Mechanism type of a Pen mechanism part.",
    }),
    materials: z.array(DetailSchema).openapi({
      description:
        "Material assignments; send an `assignmentId` as `materialAssignmentId` when adding an item.",
    }),
    name: z.string(),
    nib: DetailSchema.nullable(),
    penPartRoles: z.array(z.string()),
    productLinks: z.array(DetailSchema),
    productType: LookupSchema,
    refillCompatibility: z.array(DetailSchema),
    refillModel: z.string().nullable(),
    refillOfferings: z.array(DetailSchema),
    slug: z.string(),
    spinDiameter: DetailSchema.nullable(),
    thickness: DetailSchema.nullable(),
    thicknessWithButton: DetailSchema.nullable(),
    updatedAt: z.iso.datetime(),
    usesInserts: z.boolean().nullable(),
    weight: DetailSchema.nullable(),
    width: DetailSchema.nullable(),
  })
  .openapi("Product");

/** Lookups a client needs to describe items and products. */
const CatalogOptionsSchema = z
  .object({
    colorEffects: z.array(LookupSchema),
    colors: z.array(LookupSchema.extend({ hex: z.string() })),
    finishes: z.array(LookupSchema),
    fountainPen: DetailSchema,
    magnetPresets: z.array(DetailSchema),
    makers: z.array(LookupSchema),
    materialSpecifics: z.array(
      LookupSchema.extend({
        description: z.string().nullable(),
        materialId: z.number().int(),
      }),
    ),
    materials: z.array(LookupSchema),
    mechanisms: z.array(LookupSchema),
    patterns: z.array(LookupSchema),
    productTypes: z.array(
      LookupSchema.extend({ isPartOrAccessory: z.boolean() }),
    ),
    refillCompatibilityGroups: z.array(LookupSchema),
    terminologyAliases: z.array(
      z.object({
        canonicalKey: z.string().openapi({
          description: "Product type slug the alias names.",
        }),
        id: z.number().int(),
        isPreferred: z.boolean(),
        label: z.string(),
        makerId: z.number().int(),
      }),
    ),
  })
  .openapi("CatalogOptions");

/**
 * Builds a positive integer path parameter.
 *
 * @param name - Path parameter name.
 * @returns The parameter schema.
 */
export const idParam = (name: string) =>
  z.coerce
    .number()
    .int()
    .positive()
    .openapi({ param: { in: "path", name } });

/**
 * Answers a request whose API key was not verified because the shared cap or Clerk's own rate limit was reached.
 *
 * @param context - Request context.
 * @returns A 503 JSON response with `retry-after`.
 */
export function clerkBusy(context: Context<ApiEnv>): Response {
  // shortcut: a fixed 10 s matches Clerk's 10 s Backend API window; pass Clerk's retryAfter through if that ever differs.
  context.header("retry-after", "10");
  return context.json({ error: "service_unavailable" }, 503);
}

/** Responses every user route can return. */
export const commonResponses = {
  400: {
    content: { "application/json": { schema: ErrorSchema } },
    description: "The path or query is not valid.",
  },
  401: {
    content: { "application/json": { schema: ErrorSchema } },
    description:
      "Missing, invalid, or revoked session token or API key, a session token from a disallowed origin, or an account being erased or banned.",
  },
  429: {
    content: { "application/json": { schema: ErrorSchema } },
    description:
      "The per-user read or write limit, or for API keys the per-IP limit, was reached. Retry after 60 seconds.",
    headers: {
      "retry-after": {
        description: "Seconds to wait before retrying.",
        schema: { type: "string" as const, const: "60" },
      },
    },
  },
  500: {
    content: { "application/json": { schema: ErrorSchema } },
    description: "The request failed unexpectedly.",
  },
  503: {
    content: { "application/json": { schema: ErrorSchema } },
    description:
      "API key verification is throttled, by the shared cap or by Clerk. Retry after 10 seconds.",
    headers: {
      "retry-after": {
        description: "Seconds to wait before retrying.",
        schema: { type: "string" as const, const: "10" },
      },
    },
  },
};

/** 404 for a missing record or one that belongs to someone else. */
export const notFoundResponse = {
  404: {
    content: { "application/json": { schema: ErrorSchema } },
    description: "The record is missing or belongs to someone else.",
  },
};

/**
 * Wraps a schema as a 200 JSON response.
 *
 * @param schema - Response body schema.
 * @param description - Response description.
 * @returns OpenAPI 200 response.
 */
export const ok = (schema: z.ZodType, description: string) => ({
  200: { content: { "application/json": { schema } }, description },
});

/**
 * Builds the middleware that authenticates, limits, and cleans up after a user route.
 *
 * @param resolveRuntime - Resolves the user runtime for a request.
 * @param limiter - Per-user limit the route counts against.
 * @returns Route middleware.
 */
export function userMiddleware(
  resolveRuntime: ResolveUserRuntime,
  limiter: UserLimiter,
): MiddlewareHandler<ApiEnv> {
  return async (context, next) => {
    context.header("cache-control", "private, no-store");
    const runtime = await resolveRuntime(context);
    try {
      const actor = await runtime.authenticate(context.req.raw, {
        limiter,
        route: routePath(context),
      });
      if (actor === "rate_limited") {
        context.header("retry-after", "60");
        return context.json({ error: "rate_limited" }, 429);
      }
      if (actor === "clerk_busy") return clerkBusy(context);
      if (!actor) return context.json({ error: "unauthorized" }, 401);
      // Staff tokens act as regular users here, so they cannot read other people's records.
      context.set("userActor", { ...actor, role: "user" });
      context.set("userRuntime", runtime);
      await next();
    } finally {
      try {
        await runtime.logger?.flush();
      } finally {
        await runtime.close?.();
      }
    }
  };
}

/**
 * Formats validation issues as `{ error, fieldErrors }` keyed by the full field path.
 *
 * @param result - Validation result from the route.
 * @param context - Request context.
 * @returns A 400 response for a failed validation, otherwise nothing.
 */
export function validationHook(
  result: {
    /** Whether validation passed. */
    success: boolean;
    /** Validation error when it failed. */
    error?: z.ZodError;
  },
  context: Context<ApiEnv>,
):
  | (Response &
      TypedResponse<
        {
          /** Error code. */
          error: string;
          /** Messages by field path. */
          fieldErrors: Record<string, string[]>;
        },
        400,
        "json"
      >)
  | undefined {
  if (result.success || !result.error) return;
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const path = issue.path.join(".");
    fieldErrors[path] = [...(fieldErrors[path] ?? []), issue.message];
  }
  return context.json({ error: "invalid_request", fieldErrors }, 400);
}

/**
 * Signs live images and keeps only their public fields.
 *
 * @param images - Stored images.
 * @param services - User services that may sign URLs.
 * @returns Images without deleted entries, storage paths, or account IDs.
 */
export async function toImages(
  images: CatalogImage[],
  services: UserServices,
): Promise<z.infer<typeof ImageSchema>[]> {
  const live = images.filter((image) => image.deletedAt === null);
  const signed = services.signImageUrl
    ? await signImages(live, services.signImageUrl)
    : live;
  return signed.map((image) => ({
    contentType: image.contentType,
    // Raw catalog queries return Postgres text, not `Date`.
    createdAt: new Date(image.createdAt).toISOString(),
    fileName: image.fileName,
    id: image.id,
    position: image.position,
    size: image.size,
    url: image.url,
  }));
}

/**
 * Builds a product response from an explicit field list.
 *
 * @param product - Visible catalog product.
 * @param services - User services that may sign URLs.
 * @returns The product response without its owner.
 */
export async function toProduct(
  product: CatalogProduct,
  services: UserServices,
): Promise<z.infer<typeof ProductSchema>> {
  return {
    actuatedMechanisms: product.actuatedMechanisms ?? [],
    actuatingParts: product.actuatingParts ?? [],
    aliases: product.aliases,
    approvalStatus: product.approvalStatus,
    bearing: product.bearing,
    buttonDiameter: product.buttonDiameter,
    clickCount: product.clickCount,
    compatibleButton:
      product.compatibleButtonId === null
        ? null
        : {
            id: product.compatibleButtonId,
            name: product.compatibleButtonName,
          },
    compatibleParts: product.compatibleParts,
    compatiblePens: product.compatiblePens,
    createdAt: product.createdAt.toISOString(),
    description: product.description,
    diameter: product.diameter,
    finishOptions: product.finishOptions,
    fountainPen: product.fountainPen ?? null,
    id: product.id,
    images: await toImages(product.images, services),
    includedInsert: product.includedInsert,
    includedPlate: product.includedPlate,
    interchangeableParts: product.interchangeableParts ?? null,
    isPrivate: product.isPrivate,
    length: product.length,
    magnetConfiguration: product.magnetConfiguration ?? null,
    magnetLayout: product.magnetLayout,
    maker: {
      id: product.makerId,
      name: product.makerName,
      slug: product.makerSlug,
    },
    mechanismId: product.mechanismId ?? null,
    materials: product.materials,
    name: product.name,
    nib: product.nib ?? null,
    penPartRoles: product.penPartRoles ?? [],
    productLinks: product.productLinks,
    productType: {
      id: product.productTypeId,
      name: product.productTypeName,
      slug: product.productTypeSlug,
    },
    refillCompatibility: product.refillCompatibility,
    refillModel: product.refillModel,
    refillOfferings: product.refillOfferings,
    slug: product.slug,
    spinDiameter: product.spinDiameter,
    thickness: product.thickness,
    thicknessWithButton: product.thicknessWithButton,
    updatedAt: product.updatedAt.toISOString(),
    usesInserts: product.usesInserts,
    weight: product.weight,
    width: product.width,
  };
}

/**
 * Builds a collection response from an explicit field list.
 *
 * @param collection - Owned collection summary.
 * @param services - User services that may sign URLs.
 * @returns The collection response.
 */
export async function toCollection(
  collection: UserCollectionSummary,
  services: UserServices,
): Promise<z.infer<typeof CollectionSchema>> {
  const [coverImage] = collection.coverImage
    ? await toImages([collection.coverImage], services)
    : [];
  return {
    coverImage: coverImage ?? null,
    createdAt: collection.createdAt.toISOString(),
    description: collection.description,
    id: collection.id,
    isAdminPrivate: collection.isAdminPrivate,
    isPrivate: collection.isPrivate,
    itemCount: collection.itemCount,
    name: collection.name,
    summary: collection.summary ?? null,
    updatedAt: collection.updatedAt.toISOString(),
  };
}

/**
 * Builds an item response from an explicit field list.
 *
 * @param item - Owned collection item.
 * @param services - User services that may sign URLs.
 * @returns The item response.
 */
export async function toCollectionItem(
  item: UserCollectionItem,
  services: UserServices,
): Promise<z.infer<typeof CollectionItemSchema>> {
  const [images, productImages] = await Promise.all([
    toImages(item.images, services),
    toImages(item.productImages, services),
  ]);
  const metadata = item.metadata;
  return {
    approvalStatus: item.approvalStatus,
    bearing: item.bearing,
    bearingOverride: item.bearingOverride,
    collectionId: item.collectionId,
    collectionItemId: item.collectionItemId,
    collectionName: item.collectionName,
    current: item.currentlyOwned ?? true,
    customizedPenPartCollectionItemIds:
      item.customizedPenPartCollectionItemIds ?? [],
    description: item.description,
    descriptionOverride: item.descriptionOverride,
    displayName: item.displayName,
    effectiveSliderSetup: item.effectiveSliderSetup,
    finishOption: item.finishOption,
    finishOptionId: item.sourceProductFinishOptionId,
    fountainPen: item.fountainPen ?? null,
    images,
    installedButtonId: item.installedButtonId,
    installedInsertId: item.installedInsertId,
    installedOnSliderId: item.installedOnSliderId,
    installedPenActuations: item.installedPenActuations ?? [],
    installedPenPartCollectionItemIds:
      item.installedPenPartCollectionItemIds ?? [],
    installedPlateId: item.installedPlateId,
    installedRefillOfferingId: item.installedRefillOfferingId ?? null,
    installedRefillProductId: item.installedRefillProductId ?? null,
    isAdminPrivate: item.isAdminPrivate,
    isPrivate: item.isPrivate,
    magnetConfiguration: item.magnetConfiguration ?? null,
    maker: { id: item.makerId, name: item.makerName, slug: item.makerSlug },
    materials: item.materials,
    nib: item.nib ?? null,
    notes: (metadata?.notes ?? []).map((note) => ({
      content: note.content,
      id: note.id,
      isPublic: note.isPublic,
      name: note.name,
      position: note.position,
    })),
    ownershipPeriods: (item.ownershipPeriods ?? []).map((period) => ({
      effectiveEndDate: period.effectiveEndDate,
      effectiveStartDate: period.startDateImputed
        ? null
        : period.effectiveStartDate,
      entryReason: period.entryReason,
      exitReason: period.exitReason,
      id: period.id,
      pricePaid: period.pricePaid
        ? {
            amountMinor: period.pricePaid.amountMinor,
            currencyCode: period.pricePaid.currencyCode,
          }
        : null,
      priceSold: period.priceSold
        ? {
            amountMinor: period.priceSold.amountMinor,
            currencyCode: period.priceSold.currencyCode,
          }
        : null,
    })),
    pricePaid: metadata?.pricePaid
      ? {
          amountMinor: metadata.pricePaid.amountMinor,
          currencyCode: metadata.pricePaid.currencyCode,
          isPublic: metadata.pricePaid.isPublic,
        }
      : null,
    priceSold: metadata?.priceSold
      ? {
          amountMinor: metadata.priceSold.amountMinor,
          currencyCode: metadata.priceSold.currencyCode,
        }
      : null,
    product: { id: item.productId, name: item.name, slug: item.productSlug },
    productImages,
    productType: {
      id: item.productTypeId,
      name: item.productTypeName,
      slug: item.productTypeSlug,
    },
    savedIsPrivate: item.savedIsPrivate ?? item.isPrivate,
    serialNumber: item.serialNumber ?? null,
    statuses: {
      private: metadata?.statuses.private ?? [],
      public: metadata?.statuses.public ?? [],
    },
  };
}

/**
 * Registers the authenticated `GET` routes for collections, items, options, and products.
 *
 * @param api - Router mounted at `/api/v0`.
 * @param resolveRuntime - Resolves the user runtime for a request.
 */
export function registerUserRoutes(
  api: OpenAPIHono<ApiEnv>,
  resolveRuntime: (context: Context<ApiEnv>) => Promise<UserRuntime>,
) {
  const read = userMiddleware(resolveRuntime, "USER_READ_LIMITER");
  const security = [{ ClerkBearer: [] }];
  const collectionParams = z.object({ collectionId: idParam("collectionId") });

  api.openapi(
    createRoute({
      method: "get",
      path: "/collections",
      operationId: "listCollections",
      summary: "List the user's collections",
      tags: ["Collections"],
      security,
      middleware: [read],
      responses: {
        ...ok(z.array(CollectionSchema), "The user's collections."),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const collections = await services.collections.listOwnedCollections(
        context.get("userActor"),
      );
      return context.json(
        await Promise.all(collections.map((c) => toCollection(c, services))),
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/collections/{collectionId}",
      operationId: "getCollection",
      summary: "Read one of the user's collections",
      tags: ["Collections"],
      security,
      middleware: [read],
      request: { params: collectionParams },
      responses: {
        ...ok(CollectionSchema, "The collection."),
        ...notFoundResponse,
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const collection = await services.collections.getOwnedCollection(
        context.get("userActor"),
        context.req.valid("param").collectionId,
      );
      if (!collection) return context.json({ error: "not_found" }, 404);
      return context.json(await toCollection(collection, services), 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/collections/{collectionId}/deletion-context",
      operationId: "getCollectionDeletionContext",
      summary: "Read what deleting a collection affects",
      description:
        "`itemCount` includes sold and gifted items. Deleting the collection without moving its items deletes them too.",
      tags: ["Collections"],
      security,
      middleware: [read],
      request: { params: collectionParams },
      responses: {
        ...ok(
          z.object({
            destinations: z.array(CollectionSchema),
            itemCount: z.number().int(),
          }),
          "Collections the items can move to, and how many items the collection holds.",
        ),
        ...notFoundResponse,
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const deletion = await services.collections.getDeletionContext(
        context.get("userActor"),
        context.req.valid("param").collectionId,
      );
      if (!deletion) return context.json({ error: "not_found" }, 404);
      return context.json(
        {
          destinations: await Promise.all(
            deletion.destinations.map((c) => toCollection(c, services)),
          ),
          itemCount: deletion.itemCount,
        },
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/collection-items",
      operationId: "listCollectionItems",
      summary: "List the user's current items",
      description:
        "Leaves out sold, gifted, lost, and other departed items unless `includeDeparted=true`.",
      tags: ["Collection items"],
      security,
      middleware: [read],
      request: {
        query: z.object({
          collectionId: z.coerce
            .number()
            .int()
            .positive()
            .optional()
            .openapi({ param: { in: "query", name: "collectionId" } }),
          includeDeparted: z
            .enum(["true", "false"])
            .optional()
            .openapi({
              description:
                "Also list sold, gifted, lost, and other departed items.",
              param: { in: "query", name: "includeDeparted" },
            }),
        }),
      },
      responses: {
        ...ok(
          z.array(CollectionItemSchema),
          "The user's items; departed items only with `includeDeparted=true`.",
        ),
        ...notFoundResponse,
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const actor = context.get("userActor");
      const { collectionId, includeDeparted } = context.req.valid("query");
      if (
        collectionId !== undefined &&
        !(await services.collections.getOwnedCollection(actor, collectionId))
      )
        return context.json({ error: "not_found" }, 404);
      const items = await services.collections.listOwned(actor, collectionId, {
        includeDeparted: includeDeparted === "true",
      });
      return context.json(
        await Promise.all(
          items.map((item) => toCollectionItem(item, services)),
        ),
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/collection-items/statuses",
      operationId: "listCollectionItemStatuses",
      summary: "List item statuses for trends",
      description:
        "Current items plus departed items marked sold whose last exit was a sale, as the trends charts count them. Status keys use hyphens (`want-to-sell`), and `unstatused` marks an item with no status. To list every departed item, use `/collection-items?includeDeparted=true`.",
      tags: ["Collection items"],
      security,
      middleware: [read],
      responses: {
        ...ok(z.array(StatusItemSchema), "Items counted by the trends charts."),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const items = await services.collections.listOwnedStatusItems(
        context.get("userActor"),
      );
      return context.json(
        items.map((item) => ({
          collectionId: item.collectionId,
          collectionItemId: item.collectionItemId,
          current: item.current,
          name: item.name,
          productId: item.productId,
          statuses: item.statuses,
        })),
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/collection-items/{collectionItemId}",
      operationId: "getCollectionItem",
      summary: "Read one of the user's items",
      description: "Also returns sold, gifted, and lost items.",
      tags: ["Collection items"],
      security,
      middleware: [read],
      request: {
        params: z.object({ collectionItemId: idParam("collectionItemId") }),
      },
      responses: {
        ...ok(CollectionItemSchema, "The item."),
        ...notFoundResponse,
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const item = await services.collections.getOwnedItem(
        context.get("userActor"),
        context.req.valid("param").collectionItemId,
      );
      if (!item) return context.json({ error: "not_found" }, 404);
      return context.json(await toCollectionItem(item, services), 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/catalog/options",
      operationId: "getCatalogOptions",
      summary: "Read the catalog lookups",
      description:
        "Makers, product types, materials, finishes, colors, patterns, mechanisms, refill compatibility groups, makers' names for product types, fountain-pen options, and slider magnet presets. Find products with product search.",
      tags: ["Catalog"],
      security,
      middleware: [read],
      responses: {
        ...ok(CatalogOptionsSchema, "The catalog lookups."),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { catalog } = context.get("userRuntime").services;
      const [
        colorEffects,
        colors,
        finishes,
        fountainPen,
        magnetPresets,
        makers,
        materialSpecifics,
        materials,
        mechanisms,
        patterns,
        productTypes,
        refillCompatibilityGroups,
        terminologyAliases,
      ] = await Promise.all([
        catalog.listColorEffects(),
        catalog.listColors(),
        catalog.listFinishes(),
        catalog.listFountainPenOptions(),
        catalog.listSliderMagnetPresets(),
        catalog.listMakers(),
        catalog.listMaterialSpecifics(),
        catalog.listMaterials(),
        catalog.listMechanisms(),
        catalog.listPatterns(),
        catalog.listProductTypes(),
        catalog.listRefillCompatibilityGroups(),
        catalog.listTerminologyAliases(),
      ]);
      /**
       * Keeps a lookup's public fields.
       *
       * @param lookup - Stored lookup.
       * @returns ID, name, and slug.
       */
      const pick = (lookup: z.infer<typeof LookupSchema>) => ({
        id: lookup.id,
        name: lookup.name,
        slug: lookup.slug,
      });
      return context.json(
        {
          colorEffects: colorEffects.map(pick),
          colors: colors.map((color) => ({ ...pick(color), hex: color.hex })),
          finishes: finishes.map(pick),
          fountainPen,
          magnetPresets: magnetPresets.map((preset) => ({
            configuration: preset.configuration,
            id: preset.id,
            magnetLayout: preset.magnetLayout,
            name: preset.name,
          })),
          makers: makers.map(pick),
          materialSpecifics: materialSpecifics.map((specific) => ({
            ...pick(specific),
            description: specific.description,
            materialId: specific.materialId,
          })),
          materials: materials.map(pick),
          mechanisms: mechanisms.map(pick),
          patterns: patterns.map(pick),
          productTypes: productTypes.map((type) => ({
            ...pick(type),
            isPartOrAccessory: type.isPartOrAccessory,
          })),
          refillCompatibilityGroups: refillCompatibilityGroups.map(pick),
          terminologyAliases: terminologyAliases.map((alias) => ({
            canonicalKey: alias.canonicalKey,
            id: alias.id,
            isPreferred: alias.isPreferred,
            label: alias.label,
            makerId: alias.makerId,
          })),
        },
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/products",
      operationId: "searchProducts",
      summary: "Search catalog products",
      description:
        "Finds approved public products and your own products, including pending and private ones, by name, alias, maker, and product type. Results are ranked and come 20 per page.",
      tags: ["Catalog"],
      security,
      middleware: [read],
      request: {
        query: z.object({
          page: z.coerce
            .number()
            .int()
            .min(1)
            .default(1)
            .openapi({ param: { in: "query", name: "page" } }),
          query: z
            .string()
            .trim()
            .min(SEARCH_QUERY_MIN_LENGTH)
            .max(SEARCH_QUERY_MAX_LENGTH)
            .openapi({ param: { in: "query", name: "query" } }),
          typeSlug: z
            .string()
            .min(1)
            .optional()
            .openapi({ param: { in: "query", name: "typeSlug" } }),
        }),
      },
      responses: {
        ...ok(
          z
            .object({
              items: z.array(ProductSchema),
              page: z.number().int(),
              pageSize: z.number().int(),
              total: z.number().int(),
            })
            .openapi("ProductSearchPage"),
          "One page of matching products.",
        ),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const { page, query, typeSlug } = context.req.valid("query");
      const result = await services.catalog.searchProducts({
        page,
        productTypeSlug: typeSlug,
        query,
        viewer: context.get("userActor"),
      });
      return context.json(
        {
          items: await Promise.all(
            result.items.map((product) => toProduct(product, services)),
          ),
          page: result.page,
          pageSize: result.pageSize,
          total: result.total,
        },
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/products/{typeSlug}/{productSlug}",
      operationId: "getProduct",
      summary: "Read one catalog product",
      tags: ["Catalog"],
      security,
      middleware: [read],
      request: {
        params: z.object({
          productSlug: z
            .string()
            .min(1)
            .openapi({ param: { in: "path", name: "productSlug" } }),
          typeSlug: z
            .string()
            .min(1)
            .openapi({ param: { in: "path", name: "typeSlug" } }),
        }),
      },
      responses: {
        ...ok(ProductSchema, "The product."),
        ...notFoundResponse,
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const { productSlug, typeSlug } = context.req.valid("param");
      const product = await services.catalog.getProduct(
        typeSlug,
        productSlug,
        context.get("userActor"),
      );
      if (!product) return context.json({ error: "not_found" }, 404);
      return context.json(await toProduct(product, services), 200);
    },
    validationHook,
  );
}
