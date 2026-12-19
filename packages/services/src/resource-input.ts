import {
  maxResourceFiles,
  maxResourceImages,
} from "@package/storage/constants";
import { z } from "zod";

/** Message for every invalid resource request; the web app shows the generic error. */
const message = "error.generic";

/**
 * Largest multipart resource request, files and images together. The API buffers the
 * whole request in a Worker's 128 MB of memory, so this stays well under it.
 */
export const maxResourceRequestBytes = 16 * 1024 * 1024;

/** Most category filters one directory request may use. */
export const maxResourceCategoryFilters = 10;

/** Longest category search text; longer text is cut to this length. */
export const resourceCategorySearchLength = 60;

/** A positive resource or image ID; form fields arrive as strings. */
const positiveId = z.coerce.number(message).int(message).positive(message);

/** An optional moderation reason: blank means none. */
const reason = z
  .union([z.null(), z.literal(""), z.string().max(1000).trim().min(1)], message)
  .optional()
  .transform((value) => value || undefined);

/** A non-empty uploaded file. */
const upload = z.file(message).min(1, message);

/** Category names, at least one. */
const categories = z.array(z.string(message), message).min(1, message);

/** Resource visibility change. */
export const resourceVisibilitySchema = z.object(
  { isPublic: z.boolean(message), reason, resourceId: positiveId },
  message,
);

/** Resource soft delete or restore. */
export const resourceMutationSchema = z.object(
  { reason, resourceId: positiveId },
  message,
);

/** New resource with its first version and images. */
export const resourceUploadSchema = z.object(
  {
    categories,
    description: z.string(message),
    files: z
      .array(upload, message)
      .min(1, message)
      .max(maxResourceFiles, message),
    images: z
      .array(upload, message)
      .min(1, message)
      .max(maxResourceImages, message),
    // Form fields are text; only `"true"` makes the new resource private.
    isPrivate: z
      .enum(["true", "false"], message)
      .optional()
      .transform((value) => value === "true"),
    name: z.string(message),
  },
  message,
);

/** Resource details and images; kept images are listed by ID. */
export const resourceUpdateSchema = z
  .object(
    {
      categories,
      description: z.string(message),
      // Browsers send an empty file for an unused file input.
      images: z
        .array(z.file(message), message)
        .transform((files) => files.filter((entry) => entry.size > 0)),
      name: z.string(message),
      reason,
      resourceId: positiveId,
      retainedImageIds: z.array(positiveId, message),
    },
    message,
  )
  .refine(
    ({ images, retainedImageIds }) =>
      images.length + retainedImageIds.length >= 1 &&
      images.length + retainedImageIds.length <= maxResourceImages,
    message,
  );

/** New version of a resource's files. */
export const resourceVersionUploadSchema = z.object(
  {
    files: z
      .array(upload, message)
      .min(1, message)
      .max(maxResourceFiles, message),
    reason,
    resourceId: positiveId,
  },
  message,
);

/**
 * Reads resource form fields; repeated fields become arrays.
 *
 * @param form - Multipart form from the web app or an API client.
 * @returns Field values for the resource schemas.
 */
export function resourceFormInput(form: FormData) {
  /**
   * Reads one field.
   *
   * @param name - Field name.
   * @returns The value, or `undefined` when absent.
   */
  const one = (name: string) => form.get(name) ?? undefined;
  return {
    categories: form.getAll("categories"),
    description: one("description"),
    files: form.getAll("files"),
    images: form.getAll("images"),
    isPrivate: one("isPrivate"),
    name: one("name"),
    reason: one("reason"),
    resourceId: one("resourceId"),
    retainedImageIds: form.getAll("retainedImageIds"),
  };
}
