import { z } from "zod";

/**
 * Feedback input rules shared by the web app and the API.
 * Browser-safe: the only runtime import is `zod`.
 *
 * @packageDocumentation
 */

/** Message for any invalid feedback input: the web app shows one generic error. */
const invalid = "web.feedback.new.failure";

/** Feedback categories in display order, as the `feedback.category` column allows. */
export const feedbackInputCategories = [
  "product_type",
  "feature",
  "improvement",
  "bug",
] as const;

/** A trimmed, non-empty feedback title of at most 120 characters. */
const titleSchema = z
  .string({ error: invalid })
  .trim()
  .min(1, invalid)
  .max(120, invalid);

/** A proposed feedback title, for the duplicate check. */
export const feedbackTitleSchema = z.object(
  { title: titleSchema },
  { error: invalid },
);

/** A new feedback request. An empty or `null` category is left out. */
export const feedbackSubmitSchema = z.object(
  {
    category: z
      .union([z.enum(feedbackInputCategories), z.literal(""), z.null()], {
        error: invalid,
      })
      .optional()
      .transform((category) => category || undefined),
    description: z
      .string({ error: invalid })
      .trim()
      .min(1, invalid)
      .max(5000, invalid),
    title: titleSchema,
  },
  { error: invalid },
);
