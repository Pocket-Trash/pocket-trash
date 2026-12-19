import { z } from "zod";

/**
 * Notification input rules shared by the web app and the API.
 * Browser-safe: the only runtime import is `zod`.
 *
 * @packageDocumentation
 */

/** Notifications shown on one page of the notifications list. */
export const notificationPageSize = 20;

/** Marks viewed notifications read: one page of IDs at most. */
export const notificationReadSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(notificationPageSize),
});
