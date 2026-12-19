import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  notificationPageSize,
  notificationReadSchema,
} from "@package/services/notification-input";
import type { ApiEnv } from "./app.js";
import {
  commonResponses,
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

/** Marks viewed notifications read. */
// Derived so the schema has `.openapi`; shared schemas load before it is added.
export const NotificationReadBody = notificationReadSchema
  .extend({})
  .openapi("NotificationRead");

/** One newest-first page of the user's notifications. */
const NotificationPageSchema = z
  .object({
    items: z.array(
      z
        .object({
          createdAt: z.iso.datetime(),
          id: z.number().int(),
          message: z.string().openapi({
            description: "Markdown. Sanitize it before rendering it as HTML.",
          }),
          read: z.boolean(),
          title: z.string(),
        })
        .openapi("Notification"),
    ),
    page: z.number().int(),
    pageCount: z.number().int().openapi({
      description: "Total pages; at least 1 even with no notifications.",
    }),
  })
  .openapi("NotificationPage");

/**
 * Registers the routes that read and clear the signed-in user's notifications.
 *
 * @param api - API router mounted at the API prefix.
 * @param resolveRuntime - Resolves the user runtime for a request.
 */
export function registerNotificationRoutes(
  api: OpenAPIHono<ApiEnv>,
  resolveRuntime: ResolveUserRuntime,
) {
  const read = userMiddleware(resolveRuntime, "USER_READ_LIMITER");
  const security = [{ ClerkBearer: [] }];

  api.openapi(
    createRoute({
      method: "get",
      path: "/notifications/unread-count",
      operationId: "getUnreadNotificationCount",
      summary: "Count the user's unread notifications",
      tags: ["Notifications"],
      security,
      middleware: [read],
      responses: {
        ...ok(
          z
            .object({ unreadCount: z.number().int() })
            .openapi("UnreadNotificationCount"),
          "The unread count.",
        ),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const unreadCount = await services.notifications.countUnreadForClerkId(
        context.get("userActor").clerkId,
      );
      return context.json({ unreadCount }, 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/notifications",
      operationId: "listNotifications",
      summary: "List the user's notifications",
      description: `Newest first, ${notificationPageSize} per page. Reading a page does not mark it read.`,
      tags: ["Notifications"],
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
        }),
      },
      responses: {
        ...ok(NotificationPageSchema, "One page of notifications."),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const page = await services.notifications.listForClerkId(
        context.get("userActor").clerkId,
        context.req.valid("query").page,
      );
      return context.json(
        {
          items: page.items.map((item) => ({
            createdAt: item.createdAt,
            id: item.id,
            message: item.message,
            read: item.read,
            title: item.title,
          })),
          page: page.page,
          pageCount: page.pageCount,
        },
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "post",
      path: "/notifications/read",
      operationId: "markNotificationsRead",
      summary: "Mark notifications read",
      description: `Send up to ${notificationPageSize} IDs, one page. IDs that are not yours, or already read, are ignored.`,
      tags: ["Notifications"],
      security,
      middleware: userWriteMiddleware(resolveRuntime),
      request: { body: jsonBody(NotificationReadBody) },
      responses: {
        ...ok(
          z
            .object({ unreadCount: z.number().int() })
            .openapi("NotificationReadResult"),
          "The unread count after the update.",
        ),
        ...commonResponses,
        400: writeResponses[400],
        413: writeResponses[413],
        429: writeResponses[429],
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const unreadCount = await services.notifications.markReadForClerkId(
        context.get("userActor").clerkId,
        context.req.valid("json").ids,
      );
      return context.json({ unreadCount }, 200);
    },
    validationHook,
  );
}
