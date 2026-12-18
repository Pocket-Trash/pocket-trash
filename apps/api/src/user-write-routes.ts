import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  CollectionRuleError,
  UploadSessionError,
  type UserCollectionItem,
} from "@package/services";
import {
  collectionAddObjectSchema,
  collectionCoverSchema,
  collectionDeletionSchema,
  collectionEditObjectSchema,
  collectionItemDeletionSchema,
  collectionItemMetadataSchema,
  collectionMoneySchema,
  collectionWriteSchema,
  displayNameSchema,
  finishOptionSchema,
  idSchema,
  optionalBearingSchema,
  optionalDescriptionSchema,
  refineCollectionAdd,
  refineCollectionEdit,
  toFinishWriteOption,
} from "@package/services/collection-input";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ApiEnv } from "./app.js";
import {
  CollectionItemSchema,
  CollectionSchema,
  commonResponses,
  ErrorSchema,
  idParam,
  notFoundResponse,
  ok,
  type ResolveUserRuntime,
  toCollection,
  toCollectionItem,
  userMiddleware,
  validationHook,
} from "./user-routes.js";

/** Largest JSON body a write route accepts. */
export const maxWriteBodyBytes = 256 * 1024;

/**
 * Builds a JSON error response description.
 *
 * @param description - When the response is returned.
 * @returns OpenAPI response.
 */
const errorResponse = (description: string) => ({
  content: { "application/json": { schema: ErrorSchema } },
  description,
});

/** Responses every user write route can return. */
const writeResponses = {
  ...commonResponses,
  400: errorResponse("The path or body is not valid."),
  413: errorResponse("The JSON body is over 256 KB."),
  422: errorResponse(
    "A collection rule rejected the write, or an ID in the body is not usable.",
  ),
  429: {
    ...commonResponses[429],
    description:
      "The per-user write limit was reached. Retry after 60 seconds.",
  },
};

/** 409 when a rule, such as a unique collection name, conflicts with the write. */
const conflictResponse = {
  409: errorResponse("The write conflicts with saved data."),
};

/** 204 with no body. */
const noContent = { 204: { description: "Done." } };

/**
 * Wraps a schema as a required JSON request body.
 *
 * @param schema - Body schema.
 * @returns OpenAPI request body.
 */
const jsonBody = <T extends z.ZodType>(schema: T) => ({
  content: { "application/json": { schema } },
  required: true,
});

/** Creates a collection. */
// Derived so the schema has `.openapi`; shared schemas load before it is added.
export const CollectionCreateBody = collectionWriteSchema
  .extend({})
  .openapi("CollectionCreate");

/** Edits a collection; a field left out stays as it is. */
export const CollectionPatchBody = collectionWriteSchema
  .partial()
  .extend({
    // Without a default, so an omitted summary stays unchanged.
    summary: z
      .string()
      .trim()
      .max(200, "web.catalog.error.required")
      .nullable()
      .optional()
      .transform((value) => (value === undefined ? undefined : value || null)),
  })
  .openapi("CollectionPatch");

/** Selects or clears a collection cover. */
export const CollectionCoverBody = collectionCoverSchema
  .omit({ collectionId: true })
  .openapi("CollectionCover");

/** Confirms a collection deletion and where its items go. */
export const CollectionDeleteBody = collectionDeletionSchema
  .omit({ collectionId: true })
  .openapi("CollectionDelete");

/** Adds a product to a collection; nullable fields default to `null`. */
export const CollectionItemCreateBody = collectionAddObjectSchema
  .extend({
    bearing: optionalBearingSchema.nullable().default(null),
    buttonCustomFinish: finishOptionSchema.nullable().default(null),
    buttonFinishOptionId: idSchema.nullable().default(null),
    buttonMaterialAssignmentId: idSchema.nullable().default(null),
    buttonProductId: idSchema.nullable().default(null),
    confirmed: z.boolean().default(false),
    customFinish: finishOptionSchema.nullable().default(null),
    description: optionalDescriptionSchema.nullable().default(null),
    finishOptionId: idSchema.nullable().default(null),
    materialAssignmentId: idSchema.nullable().default(null),
  })
  .superRefine(refineCollectionAdd)
  .openapi("CollectionItemCreate");

/** Item metadata; both price keys are required, with `null` to clear, so a price is never cleared by accident. */
const ItemMetadataBody = collectionItemMetadataSchema
  .extend({
    pricePaid: collectionMoneySchema
      .extend({ isPublic: z.boolean() })
      .nullable()
      .optional(),
    priceSold: collectionMoneySchema.nullable().optional(),
  })
  .superRefine((input, context) => {
    for (const key of ["pricePaid", "priceSold"] as const)
      if (input[key] === undefined)
        context.addIssue({
          code: "custom",
          message: "web.collectionItemMetadata.saveError",
          path: [key],
        });
  });

/** Edits a collection item; a field left out stays as it is, and `null` clears it. */
export const CollectionItemPatchBody = collectionEditObjectSchema
  .omit({ collectionItemId: true })
  .extend({
    bearing: optionalBearingSchema.nullable().optional(),
    description: optionalDescriptionSchema.nullable().optional(),
    displayName: displayNameSchema.optional(),
    metadata: ItemMetadataBody.optional(),
  })
  .superRefine((input, context) =>
    refineCollectionEdit(
      // The cross-field rules read only finish fields.
      { ...input, collectionItemId: 0 } as Parameters<
        typeof refineCollectionEdit
      >[0],
      context,
    ),
  )
  .openapi("CollectionItemPatch");

/** Confirms deleting a collection item. */
export const CollectionItemDeleteBody = collectionItemDeletionSchema
  .omit({ collectionItemId: true })
  .openapi("CollectionItemDelete");

/** Body when a product is already in the user's collections. */
const DuplicateSchema = z
  .object({
    duplicateCounts: z.record(z.string(), z.number().int()),
    error: z.literal("duplicate"),
  })
  .openapi("CollectionItemDuplicate");

/**
 * Maps a collection rule failure to a response, or rethrows anything else.
 *
 * @param context - Request context.
 * @param error - Thrown error.
 * @returns 409 or 422 response.
 * @throws The error when it is not a collection rule failure.
 */
function ruleErrorResponse(context: Context<ApiEnv>, error: unknown) {
  if (error instanceof UploadSessionError && error.status === 400)
    return context.json({ error: "unprocessable", message: error.code }, 422);
  if (error instanceof UploadSessionError && error.status === 409)
    return context.json({ error: "conflict", message: error.code }, 409);
  if (!(error instanceof CollectionRuleError)) throw error;
  if (error.kind === "conflict")
    return context.json({ error: "conflict", message: error.message }, 409);
  return context.json({ error: "unprocessable", message: error.message }, 422);
}

/**
 * Maps a collection rule failure where a missing record is the one in the path.
 *
 * @param context - Request context.
 * @param error - Thrown error.
 * @returns 404, 409, or 422 response.
 * @throws The error when it is not a collection rule failure.
 */
function pathRuleErrorResponse(context: Context<ApiEnv>, error: unknown) {
  if (
    (error instanceof CollectionRuleError && error.kind === "not_found") ||
    (error instanceof UploadSessionError && error.status === 404)
  )
    return context.json({ error: "not_found" }, 404);
  return ruleErrorResponse(context, error);
}

/**
 * Builds a 400 response for one field.
 *
 * @param context - Request context.
 * @param path - Full field path.
 * @param message - Localization key for the problem.
 * @returns 400 response.
 */
function fieldError(context: Context<ApiEnv>, path: string, message: string) {
  return context.json(
    { error: "invalid_request", fieldErrors: { [path]: [message] } },
    400,
  );
}

/**
 * Checks an item edit for sale data it would change without saying so.
 *
 * @param item - Saved item.
 * @param body - Parsed edit.
 * @returns The field to report, or whether to pass `ownership` on to the service.
 */
export function checkSaleData(
  item: UserCollectionItem,
  body: z.output<typeof CollectionItemPatchBody>,
):
  | {
      /** Field to report as a 400. */
      error: {
        /** Full path of the field. */
        path: string;
        /** Localization key for the problem. */
        message: string;
      };
    }
  | {
      /** Whether the service gets `ownership`; `false` when the metadata reopens a sale itself. */
      sendOwnership: boolean;
    } {
  if (!body.metadata) return { sendOwnership: true };
  const latest = item.ownershipPeriods?.at(-1);
  const { ownership } = body;
  if (ownership?.periodId != null && ownership.periodId !== latest?.id)
    // Prices go to the period sent, while reads show the latest one.
    return {
      error: {
        message: "web.collectionItemMetadata.saveError",
        path: "ownership.periodId",
      },
    };
  const saved = item.metadata?.statuses;
  const wasSold = [
    ...(saved?.public ?? []),
    ...(saved?.private ?? []),
  ].includes("sold");
  const staysSold = [
    ...body.metadata.statuses.public,
    ...body.metadata.statuses.private,
  ].includes("sold");
  if (!wasSold || staysSold) return { sendOwnership: true };
  if (
    ownership?.periodId === latest?.id &&
    ownership?.exitReason === null &&
    ownership.effectiveEndDate === null
  )
    // Confirms undoing the sale; the service reopens the period from the metadata.
    return { sendOwnership: false };
  if (
    ownership &&
    (ownership.periodId === null ||
      (ownership.exitReason !== null && ownership.exitReason !== "sale"))
  )
    // A new period or another exit reason replaces the sale on purpose.
    return { sendOwnership: true };
  // Without a confirmation, the service would clear the sale date and price.
  return {
    error: {
      message: "web.collectionItemMetadata.statusError",
      path: "metadata.statuses",
    },
  };
}

/**
 * Finds a cleared material on an item or installed button that needs one.
 *
 * @param item - Saved item.
 * @param body - Parsed edit.
 * @returns The field path to report, or nothing.
 */
export function findClearedMaterial(
  item: UserCollectionItem,
  body: z.output<typeof CollectionItemPatchBody>,
): string | undefined {
  if (body.installedButton?.materialAssignmentId === null)
    return "installedButton.materialAssignmentId";
  if (body.materialAssignmentId !== null) return;
  if (item.productTypeSlug.startsWith("pen")) return;
  if (
    item.productTypeSlug === "fountain-pen" &&
    body.materialAssignmentIds?.length
  )
    return;
  return "materialAssignmentId";
}

/**
 * Registers the signed-in user's collection and item writes.
 *
 * @param api - OpenAPI router mounted under the API prefix.
 * @param resolveRuntime - Resolves the user runtime for a request.
 */
export function registerUserWriteRoutes(
  api: OpenAPIHono<ApiEnv>,
  resolveRuntime: ResolveUserRuntime,
) {
  const limit = bodyLimit({
    maxSize: maxWriteBodyBytes,
    /**
     * Rejects an oversized body.
     *
     * @param context - Request context.
     * @returns 413 response.
     */
    onError: (context) => {
      context.header("cache-control", "private, no-store");
      return context.json({ error: "payload_too_large" }, 413) as Response;
    },
  });
  const middleware = [
    limit,
    userMiddleware(resolveRuntime, "USER_WRITE_LIMITER"),
  ];
  const security = [{ ClerkBearer: [] }];
  const collectionParams = z.object({ collectionId: idParam("collectionId") });
  const itemParams = z.object({
    collectionItemId: idParam("collectionItemId"),
  });

  api.openapi(
    createRoute({
      method: "post",
      path: "/collections",
      operationId: "createCollection",
      summary: "Create a collection",
      tags: ["Collections"],
      security,
      middleware,
      request: { body: jsonBody(CollectionCreateBody) },
      responses: {
        201: {
          content: { "application/json": { schema: CollectionSchema } },
          description: "The new collection.",
        },
        ...conflictResponse,
        ...writeResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const actor = context.get("userActor");
      try {
        const created = await services.collections.createCollection({
          ...context.req.valid("json"),
          actor,
        });
        const collection = await services.collections.getOwnedCollection(
          actor,
          created.id,
        );
        if (!collection) throw new Error("Created collection is missing.");
        return context.json(await toCollection(collection, services), 201);
      } catch (error) {
        return ruleErrorResponse(context, error);
      }
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "patch",
      path: "/collections/{collectionId}",
      operationId: "updateCollection",
      summary: "Edit a collection",
      description:
        "A field left out stays as it is. `isPrivate` makes the collection private or public.",
      tags: ["Collections"],
      security,
      middleware,
      request: {
        params: collectionParams,
        body: jsonBody(CollectionPatchBody),
      },
      responses: {
        ...ok(CollectionSchema, "The edited collection."),
        ...notFoundResponse,
        ...conflictResponse,
        ...writeResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const actor = context.get("userActor");
      const { collectionId } = context.req.valid("param");
      const body = context.req.valid("json");
      const saved = await services.collections.getOwnedCollection(
        actor,
        collectionId,
      );
      if (!saved) return context.json({ error: "not_found" }, 404);
      try {
        await services.collections.updateCollection({
          actor,
          collectionId,
          description:
            body.description === undefined
              ? saved.description
              : body.description,
          isPrivate: body.isPrivate ?? saved.isPrivate,
          name: body.name ?? saved.name,
          reason: body.reason,
          summary:
            body.summary === undefined ? (saved.summary ?? null) : body.summary,
        });
      } catch (error) {
        return pathRuleErrorResponse(context, error);
      }
      const collection = await services.collections.getOwnedCollection(
        actor,
        collectionId,
      );
      if (!collection) return context.json({ error: "not_found" }, 404);
      return context.json(await toCollection(collection, services), 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "delete",
      path: "/collections/{collectionId}",
      operationId: "deleteCollection",
      summary: "Delete a collection",
      description:
        "Requires `confirmed: true`. `destinationCollectionId` moves the items to another of your collections; `null` deletes them, including sold and gifted items. Read `deletion-context` first for the real count.",
      tags: ["Collections"],
      security,
      middleware,
      request: {
        params: collectionParams,
        body: jsonBody(CollectionDeleteBody),
      },
      responses: {
        ...noContent,
        ...notFoundResponse,
        ...conflictResponse,
        ...writeResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const actor = context.get("userActor");
      const { collectionId } = context.req.valid("param");
      if (!(await services.collections.getOwnedCollection(actor, collectionId)))
        return context.json({ error: "not_found" }, 404);
      try {
        await services.collections.deleteCollection({
          ...context.req.valid("json"),
          actor,
          collectionId,
        });
      } catch (error) {
        return ruleErrorResponse(context, error);
      }
      return context.body(null, 204);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "put",
      path: "/collections/{collectionId}/cover",
      operationId: "setCollectionCover",
      summary: "Choose a collection's cover image",
      description: "`imageId: null` clears the cover.",
      tags: ["Collections"],
      security,
      middleware,
      request: {
        params: collectionParams,
        body: jsonBody(CollectionCoverBody),
      },
      responses: {
        ...noContent,
        ...notFoundResponse,
        ...conflictResponse,
        ...writeResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const actor = context.get("userActor");
      const { collectionId } = context.req.valid("param");
      if (!(await services.collections.getOwnedCollection(actor, collectionId)))
        return context.json({ error: "not_found" }, 404);
      try {
        await services.catalog.selectCollectionCover({
          ...context.req.valid("json"),
          actor,
          collectionId,
        });
      } catch (error) {
        return ruleErrorResponse(context, error);
      }
      return context.body(null, 204);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "post",
      path: "/collection-items",
      operationId: "createCollectionItem",
      summary: "Add a product to a collection",
      description:
        "Returns 409 with `duplicateCounts` when you already own the product. Send the same body with `confirmed: true` to add it anyway. Use `newCollection` instead of `collectionId` to create the collection in the same request.",
      tags: ["Collection items"],
      security,
      middleware,
      request: { body: jsonBody(CollectionItemCreateBody) },
      responses: {
        201: {
          content: {
            "application/json": {
              schema: z
                .object({
                  collectionId: z.number().int(),
                  collectionItemId: z.number().int(),
                })
                .openapi("CollectionItemCreated"),
            },
          },
          description: "The new item and its collection.",
        },
        409: {
          content: {
            "application/json": { schema: DuplicateSchema.or(ErrorSchema) },
          },
          description:
            "You already own the product and did not confirm, or the new collection's name is taken.",
        },
        ...writeResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      try {
        const result = await services.collections.addProduct({
          ...context.req.valid("json"),
          actor: context.get("userActor"),
        });
        if (result.status === "duplicate")
          return context.json(
            {
              duplicateCounts: Object.fromEntries(
                Object.entries(result.duplicateCounts),
              ),
              error: "duplicate" as const,
            },
            409,
          );
        return context.json(
          {
            collectionId: result.collectionId,
            collectionItemId: result.collectionItemId,
          },
          201,
        );
      } catch (error) {
        return ruleErrorResponse(context, error);
      }
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "patch",
      path: "/collection-items/{collectionItemId}",
      operationId: "updateCollectionItem",
      summary: "Edit a collection item",
      description:
        "A field left out stays as it is, and `null` clears it. `metadata` and `ownership` replace the saved values when sent. With `metadata`, send both `pricePaid` and `priceSold`. An installed part keeps its parent's privacy; sending its saved `isPrivate` back is not a change.",
      tags: ["Collection items"],
      security,
      middleware,
      request: { params: itemParams, body: jsonBody(CollectionItemPatchBody) },
      responses: {
        ...ok(CollectionItemSchema, "The edited item."),
        ...notFoundResponse,
        ...conflictResponse,
        ...writeResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const actor = context.get("userActor");
      const { collectionItemId } = context.req.valid("param");
      const body = context.req.valid("json");
      const saved = await services.collections.getOwnedItem(
        actor,
        collectionItemId,
      );
      if (!saved) return context.json({ error: "not_found" }, 404);
      const sale = checkSaleData(saved, body);
      if ("error" in sale)
        return fieldError(context, sale.error.path, sale.error.message);
      const clearedMaterial = findClearedMaterial(saved, body);
      if (clearedMaterial)
        return fieldError(
          context,
          clearedMaterial,
          "web.catalog.error.required",
        );
      const { metadata, ownership, ...fields } = body;
      try {
        await services.collections.updateItem({
          ...fields,
          actor,
          collectionItemId,
          customFinish:
            fields.customFinish && toFinishWriteOption(fields.customFinish),
          installedButton: fields.installedButton && {
            ...fields.installedButton,
            customFinish:
              fields.installedButton.customFinish &&
              toFinishWriteOption(fields.installedButton.customFinish),
          },
          metadata: metadata && {
            ...metadata,
            // The service clears a price that is left out.
            pricePaid: metadata.pricePaid ?? undefined,
            priceSold: metadata.priceSold ?? undefined,
          },
          ownership: sale.sendOwnership ? ownership : undefined,
        });
      } catch (error) {
        return ruleErrorResponse(context, error);
      }
      const item = await services.collections.getOwnedItem(
        actor,
        collectionItemId,
      );
      if (!item) return context.json({ error: "not_found" }, 404);
      return context.json(await toCollectionItem(item, services), 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "delete",
      path: "/collection-items/{collectionItemId}",
      operationId: "deleteCollectionItem",
      summary: "Delete a collection item",
      description:
        "Requires `confirmed: true`. Sold, gifted, and lost items cannot be deleted and return 404.",
      tags: ["Collection items"],
      security,
      middleware,
      request: { params: itemParams, body: jsonBody(CollectionItemDeleteBody) },
      responses: {
        ...noContent,
        ...notFoundResponse,
        ...conflictResponse,
        ...writeResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      try {
        await services.collections.deleteItem({
          ...context.req.valid("json"),
          actor: context.get("userActor"),
          collectionItemId: context.req.valid("param").collectionItemId,
        });
      } catch (error) {
        return pathRuleErrorResponse(context, error);
      }
      return context.body(null, 204);
    },
    validationHook,
  );
}
