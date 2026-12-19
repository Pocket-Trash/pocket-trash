import { z } from "zod";

/**
 * Trends input rules shared by the web app and the API.
 * Browser-safe: the only runtime import is `zod`.
 *
 * @packageDocumentation
 */

/** Stable time ranges offered by recorded-activity Trends. */
export const activityTrendRanges = [
  "week",
  "30-days",
  "6-months",
  "year",
  "all",
] as const;

/** Optional positive ID filter; coerces so query strings validate too. */
const idFilter = z.coerce.number().int().positive().optional();

/** Range and filters of the public collection lifecycle chart. */
export const publicLifecycleTrendsSchema = z.object({
  makerId: idFilter,
  materialId: idFilter,
  productTypeId: idFilter,
  range: z.enum(activityTrendRanges),
});
