import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { signImages } from "@package/services";
import { nextAvailableSlug } from "@package/services/catalog-slug";
import { catalogImageDeletionSchema } from "@package/services/collection-input";
import { measurementsEqual } from "@package/services/measurements";
import {
  productDeletionSchema,
  productFormObjectSchema,
  productVisibilitySchema,
  refineProductForm,
  toProductWriteInput,
} from "@package/services/product-input";
import type { Context } from "hono";
import type { ApiEnv } from "./app.js";
import {
  commonResponses,
  ErrorSchema,
  idParam,
  notFoundResponse,
  ok,
  ProductSchema,
  type ResolveUserRuntime,
  toProduct,
  userMiddleware,
  validationHook,
} from "./user-routes.js";
import {
  jsonBody,
  userWriteMiddleware,
  writeResponses,
} from "./user-write-routes.js";

/** Products one user can create through the API in 24 hours. */
export const maxProductsPerDay = 10;

/** One day in milliseconds. */
const dayMs = 24 * 60 * 60 * 1000;

/** Creates a product; derived so the schema has `.openapi`. */
export const ProductCreateBody = productFormObjectSchema
  .omit({ productId: true })
  .extend({})
  .superRefine((fields, context) =>
    refineProductForm({ ...fields, productId: null }, context),
  )
  .openapi("ProductCreate");

/** Fields an edit replaces even when left out, so the edit body requires them. */
const {
  aliases,
  compatiblePartProductIds,
  magnetConfiguration,
  refillCompatibility,
} = productFormObjectSchema.shape;

/** Edits a product named in the path; `confirmed` is ignored. */
export const ProductUpdateBody = productFormObjectSchema
  .omit({ productId: true })
  .extend({
    aliases: aliases.unwrap(),
    compatiblePartProductIds: compatiblePartProductIds.unwrap(),
    magnetConfiguration: magnetConfiguration.unwrap(),
    refillCompatibility: refillCompatibility.unwrap(),
  })
  .superRefine(refineProductForm)
  .openapi("ProductUpdate");

/** Makes a product private or public. */
export const ProductVisibilityBody = productVisibilitySchema
  .omit({ productId: true })
  .extend({})
  .openapi("ProductVisibility");

/** Confirms a permanent product deletion. */
export const ProductDeletionBody = productDeletionSchema
  .omit({ productId: true })
  .extend({})
  .openapi("ProductDeletion");

/** Deletes or restores a catalog image, with an optional staff reason. */
export const CatalogImageReasonBody = catalogImageDeletionSchema
  .omit({ imageId: true, targetType: true })
  .extend({})
  .openapi("CatalogImageReason");

/** Kinds of record a catalog image belongs to; rebuilt so it has `.openapi`. */
const imageTargetType = z.enum(
  catalogImageDeletionSchema.shape.targetType.options,
);

/** A product that may duplicate the one being created. */
const SimilarProductSchema = z.object({
  approvalStatus: z.string(),
  id: z.number().int(),
  name: z.string(),
  slug: z.string(),
});

/** A deleted image you can restore. */
const TrashImageSchema = z
  .object({
    contentType: z.string(),
    deletedAt: z.iso.datetime().nullable(),
    fileName: z.string(),
    id: z.number().int(),
    targetId: z.number().int(),
    targetName: z.string(),
    targetType: imageTargetType,
    url: z.string(),
  })
  .openapi("CatalogImageTrashItem");

/** Path of a product. */
const productPath = z.object({ productId: idParam("productId") });

/** Path of a catalog image. */
const imagePath = z.object({
  imageId: idParam("imageId"),
  targetType: imageTargetType.openapi({
    param: { in: "path", name: "targetType" },
  }),
});

/**
 * Reads a Postgres error code from an error or the error it wraps.
 *
 * @param error - Thrown error.
 * @returns The SQLSTATE code, if any.
 */
function postgresCode(error: unknown): string | undefined {
  for (let current = error; current instanceof Error; current = current.cause) {
    const { code } = current as Error & {
      /** SQLSTATE code. */
      code?: unknown;
    };
    if (typeof code === "string") return code;
  }
}

/**
 * Maps a catalog failure caused by the request to a response, or rethrows anything else.
 *
 * @param context - Request context.
 * @param error - Thrown error.
 * @param missing - Message that means the record in the path is missing or hidden.
 * @returns 404, 409, or 422 response.
 * @throws The error when the request did not cause it.
 */
function catalogErrorResponse(
  context: Context<ApiEnv>,
  error: unknown,
  missing?: string,
) {
  const code = postgresCode(error);
  if (code === "23503")
    return context.json(
      { error: "unprocessable", message: "invalid_reference" },
      422,
    );
  if (code === "23505")
    return context.json({ error: "conflict", message: "already_exists" }, 409);
  // The catalog service reports rule failures as plain `Error`s; anything else is a server failure.
  if (!(error instanceof Error) || error.constructor !== Error) throw error;
  // These come after the write or from configuration, so the request was not at fault.
  if (/^Failed to load |is not configured\.$/.test(error.message)) throw error;
  if (missing && error.message === missing)
    return context.json({ error: "not_found" }, 404);
  if (
    /already exists/i.test(error.message) ||
    error.message === "Product is private by an administrator."
  )
    return context.json({ error: "conflict", message: error.message }, 409);
  return context.json({ error: "unprocessable", message: error.message }, 422);
}

/** Error responses of the product write routes. */
const productWriteResponses = {
  ...writeResponses,
  ...notFoundResponse,
  409: {
    content: { "application/json": { schema: ErrorSchema } },
    description:
      "A product with that name already exists, or staff made the product private.",
  },
};

/**
 * Registers the routes that create and edit catalog products and restore catalog images.
 *
 * @param api - API router mounted at the API prefix.
 * @param resolveRuntime - Resolves the user runtime for a request.
 */
export function registerProductRoutes(
  api: OpenAPIHono<ApiEnv>,
  resolveRuntime: ResolveUserRuntime,
) {
  const read = userMiddleware(resolveRuntime, "USER_READ_LIMITER");
  const write = userWriteMiddleware(resolveRuntime);
  const security = [{ ClerkBearer: [] }];
  const tags = ["Catalog"];

  /**
   * Builds the product write input, or a 400 response when the compatible button does not fit.
   *
   * @param context - Request context.
   * @param fields - Validated product form fields.
   * @param productId - Product being edited, if any.
   * @returns Write input, or the 400 response.
   */
  async function writeInput(
    context: Context<ApiEnv>,
    fields: z.output<typeof ProductUpdateBody>,
    productId?: number,
  ) {
    const { catalog } = context.get("userRuntime").services;
    const actor = context.get("userActor");
    if (fields.compatibleButtonId) {
      // The web form checks the same: the button must be visible and match the diameter.
      const button = (await catalog.listProducts("spinner-button", actor)).find(
        ({ id }) => id === fields.compatibleButtonId,
      );
      if (
        !button ||
        (fields.buttonDiameter !== null &&
          (button.diameter === null ||
            !measurementsEqual(button.diameter, fields.buttonDiameter)))
      )
        return context.json(
          {
            error: "invalid_request",
            fieldErrors: { compatibleButtonId: ["web.catalog.error.form"] },
          },
          400,
        );
    }
    const slug = nextAvailableSlug(
      fields.name,
      await catalog.listSlugs(fields.productTypeSlug, productId),
    );
    return toProductWriteInput(fields, actor, slug);
  }

  api.openapi(
    createRoute({
      method: "post",
      path: "/catalog/products",
      operationId: "createProduct",
      summary: "Add a product to the catalog",
      description: `New products wait for staff review before other users see them. Returns 409 with \`similar\` when products of the same type and maker share most of the name's words: send the same body with \`confirmed: true\` to add it anyway. Each user can add ${maxProductsPerDay} products in 24 hours, counting products added in the web app. Upload images through the storage routes after creating the product.`,
      tags,
      security,
      middleware: write,
      request: { body: jsonBody(ProductCreateBody) },
      responses: {
        201: {
          content: { "application/json": { schema: ProductSchema } },
          description: "The new product.",
        },
        ...productWriteResponses,
        409: {
          content: {
            "application/json": {
              schema: z
                .object({
                  error: z.literal("similar"),
                  similar: z.array(SimilarProductSchema),
                })
                .openapi("SimilarProducts")
                .or(ErrorSchema),
            },
          },
          description:
            "Similar products exist; send `confirmed: true` to add it anyway. Or a product with that name already exists.",
        },
        429: {
          content: { "application/json": { schema: ErrorSchema } },
          description: `\`daily_product_limit\`: you added ${maxProductsPerDay} products in the last 24 hours. Otherwise the per-user write limit; retry after 60 seconds.`,
        },
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const actor = context.get("userActor");
      const fields = context.req.valid("json");
      const recent = await services.catalog.countProductsCreatedSince(
        actor.clerkId,
        new Date(Date.now() - dayMs),
      );
      if (recent >= maxProductsPerDay)
        return context.json({ error: "daily_product_limit" }, 429);
      if (!fields.confirmed) {
        const similar = await services.catalog.findSimilarProducts({
          makerId: fields.makerId,
          name: fields.name,
          productTypeSlug: fields.productTypeSlug,
          viewer: actor,
        });
        if (similar.length > 0)
          return context.json(
            {
              error: "similar" as const,
              similar: similar.map(({ approvalStatus, id, name, slug }) => ({
                approvalStatus,
                id,
                name,
                slug,
              })),
            },
            409,
          );
      }
      const input = await writeInput(context, fields);
      if (input instanceof Response) return input;
      try {
        const product = await services.catalog.createProduct(input);
        return context.json(await toProduct(product, services), 201);
      } catch (error) {
        return catalogErrorResponse(context, error);
      }
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "put",
      path: "/catalog/products/{productId}",
      operationId: "updateProduct",
      summary: "Edit a product you added",
      description:
        "Replaces the product's fields with the body, which has the create fields. `aliases`, `compatiblePartProductIds`, `magnetConfiguration`, and `refillCompatibility` are required, because the edit replaces them; send the current values to keep them. Build the body from `GET /products/{typeSlug}/{productSlug}`: see the user API guide for how response fields map to body fields. `productTypeSlug` must match the product's type. A product you cannot edit returns `404`.",
      tags,
      security,
      middleware: write,
      request: { body: jsonBody(ProductUpdateBody), params: productPath },
      responses: {
        ...ok(ProductSchema, "The edited product."),
        ...productWriteResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const { productId } = context.req.valid("param");
      const input = await writeInput(
        context,
        context.req.valid("json"),
        productId,
      );
      if (input instanceof Response) return input;
      try {
        const product = await services.catalog.updateProduct({
          ...input,
          productId,
        });
        await services.trends.refreshPublicCollectionItemTrends();
        return context.json(await toProduct(product, services), 200);
      } catch (error) {
        return catalogErrorResponse(context, error, "Product does not exist.");
      }
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "put",
      path: "/catalog/products/{productId}/visibility",
      operationId: "setProductVisibility",
      summary: "Make a product you added private or public",
      description:
        "A product staff made private stays private and returns `409`.",
      tags,
      security,
      middleware: write,
      request: { body: jsonBody(ProductVisibilityBody), params: productPath },
      responses: {
        204: { description: "Done." },
        ...productWriteResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      try {
        await services.catalog.setVisibility({
          ...context.req.valid("json"),
          actor: context.get("userActor"),
          productId: context.req.valid("param").productId,
        });
        return context.body(null, 204);
      } catch (error) {
        return catalogErrorResponse(context, error, "Product does not exist.");
      }
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "delete",
      path: "/catalog/products/{productId}",
      operationId: "deleteProduct",
      summary: "Permanently delete a product you added",
      description:
        "Send `confirmed: true`. A product that collection items or other products still use returns `409` and stays.",
      tags,
      security,
      middleware: write,
      request: { body: jsonBody(ProductDeletionBody), params: productPath },
      responses: {
        204: { description: "Deleted." },
        ...productWriteResponses,
        409: {
          content: { "application/json": { schema: ErrorSchema } },
          description: "Something still uses the product.",
        },
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      try {
        const deleted = await services.catalog.deleteProduct({
          ...context.req.valid("json"),
          actor: context.get("userActor"),
          productId: context.req.valid("param").productId,
        });
        return deleted
          ? context.body(null, 204)
          : context.json({ error: "conflict", message: "in_use" }, 409);
      } catch (error) {
        // On a delete, a foreign-key violation means something still uses the product.
        if (postgresCode(error) === "23503")
          return context.json({ error: "conflict", message: "in_use" }, 409);
        return catalogErrorResponse(context, error, "Product does not exist.");
      }
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/catalog/images/trash",
      operationId: "listCatalogImageTrash",
      summary: "List catalog images you deleted",
      description:
        "Images you deleted from makers, materials, products, and collection items. Restore one with the restore route.",
      tags,
      security,
      middleware: [read],
      responses: {
        ...ok(z.array(TrashImageSchema), "Deleted images, newest first."),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const trash = await services.catalog.listImageTrash({
        actor: context.get("userActor"),
      });
      const signed = services.signImageUrl
        ? await signImages(trash, services.signImageUrl)
        : trash;
      return context.json(
        signed.map((image) => ({
          contentType: image.contentType,
          deletedAt: image.deletedAt?.toISOString() ?? null,
          fileName: image.fileName,
          id: image.id,
          targetId: image.targetId,
          targetName: image.targetName,
          targetType: image.targetType,
          url: image.url,
        })),
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "delete",
      path: "/catalog/images/{targetType}/{imageId}",
      operationId: "deleteCatalogImage",
      summary: "Move a catalog image to your trash",
      description:
        "Restore it from the trash with the restore route. Deleting through the storage routes is permanent instead.",
      tags,
      security,
      middleware: write,
      request: { body: jsonBody(CatalogImageReasonBody), params: imagePath },
      responses: {
        204: { description: "Moved to the trash." },
        ...productWriteResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      try {
        await services.catalog.softDeleteImage({
          ...context.req.valid("json"),
          ...context.req.valid("param"),
          actor: context.get("userActor"),
        });
        return context.body(null, 204);
      } catch (error) {
        return catalogErrorResponse(context, error, "Image does not exist.");
      }
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "post",
      path: "/catalog/images/{targetType}/{imageId}/restore",
      operationId: "restoreCatalogImage",
      summary: "Restore a catalog image you deleted",
      tags,
      security,
      middleware: write,
      request: {
        body: jsonBody(CatalogImageReasonBody),
        params: imagePath,
      },
      responses: {
        204: { description: "Restored." },
        ...productWriteResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      try {
        await services.catalog.restoreImage({
          ...context.req.valid("json"),
          ...context.req.valid("param"),
          actor: context.get("userActor"),
        });
        return context.body(null, 204);
      } catch (error) {
        return catalogErrorResponse(context, error, "Image does not exist.");
      }
    },
    validationHook,
  );
}
