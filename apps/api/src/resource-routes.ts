import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { ResourceRuleError, UploadSessionError } from "@package/services";
import {
  maxResourceCategoryFilters,
  maxResourceRequestBytes,
  resourceCategorySearchLength,
  resourceFormInput,
  resourceMutationSchema,
  resourceUpdateSchema,
  resourceUploadSchema,
  resourceVersionUploadSchema,
  resourceVisibilitySchema,
} from "@package/services/resource-input";
import type { Context, MiddlewareHandler } from "hono";
import type { ApiEnv } from "./app.js";
import {
  commonResponses,
  ErrorSchema,
  idParam,
  notFoundResponse,
  ok,
  type ResolveUserRuntime,
  userMiddleware,
  validationHook,
} from "./user-routes.js";
import {
  jsonBody,
  userWriteMiddleware,
  writeResponses,
} from "./user-write-routes.js";

/** Resource soft delete or restore. */
// Derived so the schema has `.openapi`; shared schemas load before it is added.
export const ResourceMutationBody = resourceMutationSchema
  .omit({ resourceId: true })
  .openapi("ResourceMutation");

/** Resource visibility change. */
// Derived so the schema has `.openapi`; shared schemas load before it is added.
export const ResourceVisibilityBody = resourceVisibilitySchema
  .omit({ resourceId: true })
  .openapi("ResourceVisibility");

/** A resource category. */
const Category = z.object({
  id: z.number().int(),
  name: z.string(),
  slug: z.string(),
});

/** Uploader fields; the username is `null` while the uploader's profile is private. */
const uploader = {
  uploaderIsProfilePublic: z.boolean(),
  uploaderUsername: z.string().nullable(),
};

/** A resource in a list. */
const ResourceCard = z
  .object({
    ...uploader,
    canEdit: z.boolean(),
    categories: z.array(Category),
    coverImageUrl: z.string().nullable(),
    createdAt: z.iso.datetime(),
    currentVersion: z.object({
      fileCount: z.number().int(),
      fileId: z.number().int(),
      fileName: z.string(),
      id: z.number().int(),
      version: z.number().int(),
    }),
    downloadCount: z.number().int(),
    id: z.number().int(),
    isPrivate: z.boolean(),
    name: z.string(),
    privateReason: z.string().nullable(),
  })
  .openapi("ResourceCard");

/** A resource version and its files. */
const Version = z.object({
  createdAt: z.iso.datetime(),
  downloadCount: z.number().int(),
  files: z.array(
    z.object({
      contentType: z.string(),
      fileName: z.string(),
      id: z.number().int(),
      size: z.number().int(),
    }),
  ),
  id: z.number().int(),
  version: z.number().int(),
});

/** A resource with its images and versions. */
const ResourceDetail = z
  .object({
    ...uploader,
    canEdit: z.boolean(),
    categories: z.array(Category),
    createdAt: z.iso.datetime(),
    currentVersion: Version,
    description: z.string(),
    downloadCount: z.number().int(),
    id: z.number().int(),
    images: z.array(
      z.object({
        contentType: z.string(),
        fileName: z.string(),
        id: z.number().int(),
        position: z.number().int(),
        size: z.number().int(),
        url: z.string(),
      }),
    ),
    isAdminPrivate: z.boolean(),
    isOwner: z.boolean(),
    isPrivate: z.boolean(),
    name: z.string(),
    privateReason: z.string().nullable(),
    privatedAt: z.iso.datetime().nullable(),
    versions: z.array(Version),
  })
  .openapi("ResourceDetail");

/** A deleted resource the caller can restore. */
const TrashItem = z
  .object({
    deletedAt: z.iso.datetime(),
    deletedByRole: z.string(),
    deletedByUsername: z.string(),
    id: z.number().int(),
    isPrivate: z.boolean(),
    name: z.string(),
    uploaderUsername: z.string(),
  })
  .openapi("ResourceTrashItem");

/** A signed download link. */
const Download = z.object({ url: z.string() }).openapi("ResourceDownload");

/**
 * Normalizes a service result to JSON, then keeps only the fields the schema declares.
 *
 * @param schema - Response schema; its objects drop undeclared fields.
 * @param value - Service result, possibly with dates and extra fields.
 * @returns The JSON response body.
 * @template T - Response schema type.
 */
function publicFields<T extends z.ZodType>(
  schema: T,
  value: unknown,
): z.infer<T> {
  return schema.parse(JSON.parse(JSON.stringify(value)));
}

/**
 * Converts a timestamp to ISO 8601; raw queries return Postgres text, not `Date`.
 *
 * @param value - Timestamp as a `Date` or Postgres text.
 * @returns ISO 8601 timestamp.
 */
function iso(value: Date | string): string {
  return new Date(value).toISOString();
}

/**
 * Masks the uploader's username while their profile is private.
 *
 * @param resource - Resource with uploader fields.
 * @returns The resource with the username masked.
 * @template T - Resource shape.
 */
function maskUploader<
  T extends {
    /** Whether the uploader's profile is public. */
    uploaderIsProfilePublic: boolean;
    /** Uploader username. */
    uploaderUsername: string | null;
  },
>(resource: T): T {
  return resource.uploaderIsProfilePublic
    ? resource
    : { ...resource, uploaderUsername: null };
}

/**
 * Maps a resource rule or upload failure to a response, or rethrows anything else.
 *
 * @param context - Request context.
 * @param error - Thrown error.
 * @returns 404, 409, 422, or 502 response.
 * @throws The error when it is not a resource rule or upload failure.
 */
function uploadErrorResponse(context: Context<ApiEnv>, error: unknown) {
  if (error instanceof UploadSessionError) {
    if (error.status === 400)
      return context.json({ error: "unprocessable", message: error.code }, 422);
    if (error.status === 404) return context.json({ error: "not_found" }, 404);
    if (error.status === 409)
      return context.json({ error: "conflict", message: error.code }, 409);
    if (error.status === 502)
      return context.json({ error: "bad_gateway", message: error.code }, 502);
  }
  return resourceErrorResponse(context, error);
}

/**
 * Maps a resource rule failure to a response, or rethrows anything else.
 *
 * @param context - Request context.
 * @param error - Thrown error.
 * @returns 404 or 422 response.
 * @throws The error when it is not a resource rule failure.
 */
function resourceErrorResponse(context: Context<ApiEnv>, error: unknown) {
  if (!(error instanceof ResourceRuleError)) throw error;
  if (error.kind === "not_found")
    return context.json({ error: "not_found" }, 404);
  return context.json({ error: "unprocessable", message: error.message }, 422);
}

/**
 * Reads uploaded files into the shape the resource service takes.
 *
 * @param files - Uploaded files.
 * @returns File bytes, type, and name.
 */
async function uploads(files: readonly unknown[]) {
  return await Promise.all(
    // zod types parsed files minimally; they are the runtime's `File`s.
    (files as File[]).map(async (file) => ({
      bytes: new Uint8Array(await file.arrayBuffer()),
      contentType: file.type,
      fileName: file.name,
    })),
  );
}

/** Multipart field descriptions for the OpenAPI document. */
const multipartFields = {
  categories: z
    .array(z.string())
    .openapi({ description: "Category names; repeat the field." }),
  description: z.string(),
  files: z.array(z.string().openapi({ format: "binary" })).openapi({
    description: "1 to 10 files; repeat the field.",
  }),
  images: z.array(z.string().openapi({ format: "binary" })).openapi({
    description: "1 to 10 images; repeat the field.",
  }),
  name: z.string(),
  reason: z.string().optional(),
  retainedImageIds: z
    .array(z.number().int())
    .openapi({ description: "IDs of current images to keep." }),
};

/** Responses every multipart write shares. */
const multipartResponses = {
  ...writeResponses,
  ...notFoundResponse,
  409: {
    content: { "application/json": { schema: ErrorSchema } },
    description:
      "An earlier upload of this resource has not finished (`upload_in_progress`); a failed upload holds it for up to an hour. `message` gives the code.",
  },
  413: {
    content: { "application/json": { schema: ErrorSchema } },
    description: "The request is over 16 MB.",
  },
  502: {
    content: { "application/json": { schema: ErrorSchema } },
    description:
      "File storage failed (`upload_failed`) and nothing was published; retry. For an existing resource, a retry may get `409 upload_in_progress` for up to an hour.",
  },
  422: {
    content: { "application/json": { schema: ErrorSchema } },
    description:
      "The service rejected the upload: duplicate file names, too many images, an image already in use, or invalid categories. `message` is a service message or `invalid_request`.",
  },
};

/**
 * Registers the resource routes.
 *
 * @param api - API router mounted at the API prefix.
 * @param resolveRuntime - Resolves the user runtime for a request.
 */
export function registerResourceRoutes(
  api: OpenAPIHono<ApiEnv>,
  resolveRuntime: ResolveUserRuntime,
) {
  const read = userMiddleware(resolveRuntime, "USER_READ_LIMITER");
  const write = userWriteMiddleware(resolveRuntime);
  const [uploadLimit, uploadAuth] = userWriteMiddleware(
    resolveRuntime,
    maxResourceRequestBytes,
  ) as [MiddlewareHandler<ApiEnv>, MiddlewareHandler<ApiEnv>];
  const security = [{ ClerkBearer: [] }];
  const tags = ["Resources"];
  const resourceId = z.object({ resourceId: idParam("resourceId") });

  api.openapi(
    createRoute({
      method: "get",
      path: "/resources",
      operationId: "listResources",
      summary: "List resources",
      description:
        "Resources you can see, filtered by category slug (`guides`, not `Guides`). Repeat `category` to match any of several.",
      tags,
      security,
      middleware: [read],
      request: {
        query: z.object({
          category: z
            .union([
              z.string(),
              z.array(z.string()).max(maxResourceCategoryFilters),
            ])
            .optional()
            .openapi({ param: { in: "query", name: "category" } }),
        }),
      },
      responses: {
        ...ok(
          z
            .object({
              categories: z.array(Category),
              invalidFilters: z.array(z.string()),
              resources: z.array(ResourceCard),
            })
            .openapi("ResourceDirectory"),
          "Matching resources, every category, and any unknown filters.",
        ),
        ...commonResponses,
        422: {
          content: { "application/json": { schema: ErrorSchema } },
          description: "A `category` is not a lowercase slug such as `guides`.",
        },
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const actor = context.get("userActor");
      const { category } = context.req.valid("query");
      let directory: Awaited<
        ReturnType<typeof services.resources.listDirectory>
      >;
      try {
        directory = await services.resources.listDirectory(
          [category ?? []].flat(),
          actor,
        );
      } catch (error) {
        if (!(error instanceof ResourceRuleError)) throw error;
        return context.json(
          { error: "unprocessable", message: error.message },
          422,
        );
      }
      return context.json(
        {
          categories: publicFields(z.array(Category), directory.categories),
          invalidFilters: directory.invalidFilters,
          resources: publicFields(
            z.array(ResourceCard),
            directory.resources.map((resource) =>
              maskUploader({
                ...resource,
                canEdit: resource.uploaderClerkId === actor.clerkId,
                createdAt: iso(resource.createdAt),
              }),
            ),
          ),
        },
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/resources/categories",
      operationId: "listResourceCategories",
      summary: "Search resource categories",
      tags,
      security,
      middleware: [read],
      request: {
        query: z.object({
          search: z
            .string()
            .default("")
            .transform((search) =>
              search.slice(0, resourceCategorySearchLength),
            )
            .openapi({
              description: `Matched against names; cut to ${resourceCategorySearchLength} characters.`,
              param: { in: "query", name: "search" },
            }),
        }),
      },
      responses: {
        ...ok(z.array(Category), "Up to 20 categories, by name."),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const categories = await services.resources.listCategories(
        context.req.valid("query").search,
      );
      return context.json(publicFields(z.array(Category), categories), 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/resources/mine",
      operationId: "listMyResources",
      summary: "List your resources",
      tags,
      security,
      middleware: [read],
      responses: {
        ...ok(z.array(ResourceCard), "Your resources that are not deleted."),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const actor = context.get("userActor");
      const directory = await services.resources.listDirectory([], actor);
      return context.json(
        publicFields(
          z.array(ResourceCard),
          directory.resources
            .filter((resource) => resource.uploaderClerkId === actor.clerkId)
            .map((resource) => ({
              ...resource,
              canEdit: true,
              createdAt: iso(resource.createdAt),
            })),
        ),
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/resources/trash",
      operationId: "listMyResourceTrash",
      summary: "List your deleted resources",
      description: "Resources you deleted and can still restore, newest first.",
      tags,
      security,
      middleware: [read],
      responses: {
        ...ok(z.array(TrashItem), "Your deleted resources."),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const trash = await services.resources.listOwnerTrash(
        context.get("userActor").clerkId,
      );
      return context.json(
        publicFields(
          z.array(TrashItem),
          trash.map((item) => ({ ...item, deletedAt: iso(item.deletedAt) })),
        ),
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/resources/{resourceId}",
      operationId: "getResource",
      summary: "Read a resource",
      description:
        "`canEdit` and `isOwner` say whether you may change it. Private resources are visible only to their uploader.",
      tags,
      security,
      middleware: [read],
      request: { params: resourceId },
      responses: {
        ...ok(ResourceDetail, "The resource."),
        ...notFoundResponse,
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const actor = context.get("userActor");
      const detail = await services.resources.getDetail(
        context.req.valid("param").resourceId,
        actor,
      );
      if (!detail) return context.json({ error: "not_found" }, 404);
      const isOwner = detail.uploaderClerkId === actor.clerkId;
      return context.json(
        publicFields(
          ResourceDetail,
          isOwner
            ? { ...detail, canEdit: true, isOwner }
            : maskUploader({ ...detail, canEdit: false, isOwner }),
        ),
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "post",
      path: "/resources/{resourceId}/files/{fileId}/download",
      operationId: "downloadResourceFile",
      summary: "Get a download link for one file",
      description: "Counts one download. The link expires.",
      tags,
      security,
      middleware: write,
      request: {
        params: resourceId.extend({ fileId: idParam("fileId") }),
      },
      responses: {
        ...ok(Download, "A signed link to the file."),
        ...notFoundResponse,
        ...writeResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const { fileId, resourceId: id } = context.req.valid("param");
      const url = await services.resources.downloadFile(
        id,
        fileId,
        context.get("userActor"),
      );
      if (!url) return context.json({ error: "not_found" }, 404);
      return context.json({ url }, 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "post",
      path: "/resources/{resourceId}/versions/{versionId}/download",
      operationId: "downloadResourceVersion",
      summary: "Get a download link for a version's files as a ZIP",
      description:
        "Counts one download. The link expires. A version with one file has no ZIP and returns `404`; download the file instead.",
      tags,
      security,
      middleware: write,
      request: {
        params: resourceId.extend({ versionId: idParam("versionId") }),
      },
      responses: {
        ...ok(Download, "A signed link to the ZIP."),
        ...notFoundResponse,
        ...writeResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const { resourceId: id, versionId } = context.req.valid("param");
      const url = await services.resources.downloadVersion(
        id,
        versionId,
        context.get("userActor"),
      );
      if (!url) return context.json({ error: "not_found" }, 404);
      return context.json({ url }, 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "put",
      path: "/resources/{resourceId}/visibility",
      operationId: "setResourceVisibility",
      summary: "Make your resource public or private",
      tags,
      security,
      middleware: write,
      request: {
        params: resourceId,
        body: jsonBody(ResourceVisibilityBody),
      },
      responses: {
        204: { description: "The visibility changed." },
        ...notFoundResponse,
        ...writeResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      try {
        await services.resources.setVisibility({
          ...context.req.valid("json"),
          actor: context.get("userActor"),
          resourceId: context.req.valid("param").resourceId,
        });
      } catch (error) {
        return resourceErrorResponse(context, error);
      }
      return context.body(null, 204);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "delete",
      path: "/resources/{resourceId}",
      operationId: "deleteResource",
      summary: "Delete your resource",
      description:
        "Moves it to your trash; `POST /resources/{resourceId}/restore` brings it back.",
      tags,
      security,
      middleware: write,
      request: {
        params: resourceId,
        body: { ...jsonBody(ResourceMutationBody), required: false },
      },
      responses: {
        ...ok(
          z.object({ deletedByRole: z.string() }).openapi("ResourceDeletion"),
          "The resource is in the trash.",
        ),
        ...notFoundResponse,
        ...writeResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      try {
        const { deletedByRole } = await services.resources.softDelete({
          ...context.req.valid("json"),
          actor: context.get("userActor"),
          resourceId: context.req.valid("param").resourceId,
        });
        return context.json({ deletedByRole }, 200);
      } catch (error) {
        return resourceErrorResponse(context, error);
      }
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "post",
      path: "/resources/{resourceId}/restore",
      operationId: "restoreResource",
      summary: "Restore your deleted resource",
      tags,
      security,
      middleware: write,
      request: {
        params: resourceId,
        body: { ...jsonBody(ResourceMutationBody), required: false },
      },
      responses: {
        204: { description: "The resource is back." },
        ...notFoundResponse,
        ...writeResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      try {
        await services.resources.restore({
          ...context.req.valid("json"),
          actor: context.get("userActor"),
          resourceId: context.req.valid("param").resourceId,
        });
      } catch (error) {
        return resourceErrorResponse(context, error);
      }
      return context.body(null, 204);
    },
    validationHook,
  );

  // Multipart bodies use plain routes with the shared schemas; see api-contracts.md.
  api.openAPIRegistry.registerPath({
    method: "post",
    path: "/resources",
    operationId: "createResource",
    summary: "Upload a resource",
    tags,
    security,
    request: {
      body: {
        content: {
          "multipart/form-data": {
            schema: z.object({
              categories: multipartFields.categories,
              description: multipartFields.description,
              files: multipartFields.files,
              images: multipartFields.images,
              isPrivate: z.enum(["true", "false"]).optional().openapi({
                description:
                  "`true` makes the new resource visible only to you.",
              }),
              name: multipartFields.name,
            }),
          },
        },
        required: true,
      },
    },
    responses: {
      201: {
        content: {
          "application/json": { schema: z.object({ id: z.number().int() }) },
        },
        description: "The resource was created.",
      },
      ...multipartResponses,
    },
  });
  api.post("/resources", uploadAuth, uploadLimit, async (context) => {
    const input = await readForm(context, resourceUploadSchema);
    if (input instanceof Response) return input;
    const { services } = context.get("userRuntime");
    try {
      const { id } = await services.resources.create({
        ...input,
        actor: context.get("userActor"),
        files: await uploads(input.files),
        images: await uploads(input.images),
      });
      return context.json({ id }, 201);
    } catch (error) {
      return uploadErrorResponse(context, error);
    }
  });

  api.openAPIRegistry.registerPath({
    method: "put",
    path: "/resources/{resourceId}",
    operationId: "updateResource",
    summary: "Replace your resource's details and images",
    description:
      "Send every field. Images not listed in `retainedImageIds` are removed; 1 to 10 images in all.",
    tags,
    security,
    request: {
      params: resourceId,
      body: {
        content: {
          "multipart/form-data": {
            schema: z.object({
              categories: multipartFields.categories,
              description: multipartFields.description,
              images: multipartFields.images.optional(),
              name: multipartFields.name,
              reason: multipartFields.reason,
              retainedImageIds: multipartFields.retainedImageIds.optional(),
            }),
          },
        },
        required: true,
      },
    },
    responses: {
      ...ok(z.object({ id: z.number().int() }), "The resource changed."),
      ...multipartResponses,
    },
  });
  api.put(
    "/resources/:resourceId",
    uploadAuth,
    uploadLimit,
    async (context) => {
      const input = await readForm(context, resourceUpdateSchema);
      if (input instanceof Response) return input;
      const { services } = context.get("userRuntime");
      try {
        const { id } = await services.resources.update({
          ...input,
          actor: context.get("userActor"),
          images: await uploads(input.images),
        });
        return context.json({ id }, 200);
      } catch (error) {
        return uploadErrorResponse(context, error);
      }
    },
  );

  api.openAPIRegistry.registerPath({
    method: "post",
    path: "/resources/{resourceId}/versions",
    operationId: "uploadResourceVersion",
    summary: "Upload a new version of your resource's files",
    tags,
    security,
    request: {
      params: resourceId,
      body: {
        content: {
          "multipart/form-data": {
            schema: z.object({
              files: multipartFields.files,
              reason: multipartFields.reason,
            }),
          },
        },
        required: true,
      },
    },
    responses: {
      201: {
        content: {
          "application/json": {
            schema: z.object({
              id: z.number().int(),
              version: z.number().int(),
            }),
          },
        },
        description: "The new version.",
      },
      ...multipartResponses,
    },
  });
  api.post(
    "/resources/:resourceId/versions",
    uploadAuth,
    uploadLimit,
    async (context) => {
      const input = await readForm(context, resourceVersionUploadSchema);
      if (input instanceof Response) return input;
      const { services } = context.get("userRuntime");
      try {
        const version = await services.resources.addVersion({
          actor: context.get("userActor"),
          files: await uploads(input.files),
          reason: input.reason,
          resourceId: input.resourceId,
        });
        return context.json({ id: version.id, version: version.version }, 201);
      } catch (error) {
        return uploadErrorResponse(context, error);
      }
    },
  );
}

/**
 * Parses a multipart resource form with a shared schema; the path's resource ID wins.
 *
 * @param context - Request context.
 * @param schema - Shared resource schema.
 * @returns The parsed input, or a 400 response.
 * @template T - Schema type.
 */
async function readForm<T extends z.ZodType>(
  context: Context<ApiEnv>,
  schema: T,
): Promise<z.output<T> | Response> {
  const form = await context.req.formData().catch(() => null);
  if (!form)
    return context.json(
      { error: "invalid_request", fieldErrors: { "": ["error.generic"] } },
      400,
    );
  const result = schema.safeParse({
    ...resourceFormInput(form),
    resourceId: context.req.param("resourceId"),
  });
  return validationHook(result, context) ?? (result.data as z.output<T>);
}
