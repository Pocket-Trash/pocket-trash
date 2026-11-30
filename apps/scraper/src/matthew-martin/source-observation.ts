import { z } from "zod";
import { isMatthewImageUrl, isMatthewSourceUrl } from "./urls.js";

/** Validated source observation; catalog products remain unnumbered families. */
export const matthewItemSchema = z.object({
  family: z.enum(["og1", "og2", "og3", "shonk"]),
  sourceId: z.string().min(1).max(300),
  serialNumber: z.number().int().positive().nullable(),
  productUrl: z.url().refine(isMatthewSourceUrl),
  verification: z.enum(["live", "archived"]),
  archiveUrl: z.url().refine(isMatthewSourceUrl).nullable(),
  title: z.string().min(1).max(500),
  description: z.string().max(5000).nullable(),
  materials: z.array(z.string()),
  finishes: z.array(z.string()),
  colors: z.array(z.string()),
  patterns: z.array(z.string()),
  unmappedTerms: z.array(z.string()),
  connectorFamily: z.literal("international").nullable(),
  cartridgeConverterLength: z.enum(["short", "short-and-long"]).nullable(),
  images: z.array(
    z.object({
      sourceImageId: z.string().min(1),
      sourceUrl: z.url().refine(isMatthewImageUrl),
      position: z.number().int().nonnegative(),
    }),
  ),
  detailsHash: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
});

/** Portable observation accepted by the item queue and catalog synchronizer. */
export type MatthewItem = z.infer<typeof matthewItemSchema>;
