import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  type FeedbackListItem,
  FeedbackStateError,
  FeedbackSubmissionLimitError,
} from "@package/services";
import {
  feedbackInputCategories,
  feedbackSubmitSchema,
  feedbackTitleSchema,
} from "@package/services/feedback-input";
import type { ApiEnv } from "./app.js";
import {
  commonResponses,
  ErrorSchema,
  idParam,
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

/** A proposed title for the similar-feedback check. */
// Derived so the schema has `.openapi`; shared schemas load before it is added.
export const FeedbackTitleBody = feedbackTitleSchema
  .extend({})
  .openapi("FeedbackTitle");

/** A new feedback request. */
// Derived so the schema has `.openapi`; shared schemas load before it is added.
export const FeedbackSubmitBody = feedbackSubmitSchema
  .extend({})
  .openapi("FeedbackSubmit");

/** One feedback request as any signed-in user sees it. */
const FeedbackSchema = z
  .object({
    category: z.enum(feedbackInputCategories).nullable(),
    completedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    description: z.string(),
    hasPermanentVote: z.boolean().openapi({
      description:
        "Whether your vote is the submitter's own, which cannot be removed.",
    }),
    hasVoted: z.boolean(),
    id: z.number().int(),
    status: z.string(),
    title: z.string(),
    updatedAt: z.iso.datetime(),
    voteCount: z.number().int(),
  })
  .openapi("Feedback");

/** Search text, trimmed, at most 120 characters. */
const search = z
  .string()
  .trim()
  .max(120)
  .default("")
  .openapi({ param: { in: "query", name: "search" } });

/**
 * Builds a feedback response from an explicit field list.
 *
 * @param feedback - Feedback row from the service.
 * @returns The feedback without its submitter or Linear IDs.
 */
function toFeedback(
  feedback: FeedbackListItem,
): z.infer<typeof FeedbackSchema> {
  return {
    category: feedback.category,
    completedAt: feedback.completedAt?.toISOString() ?? null,
    createdAt: feedback.createdAt.toISOString(),
    description: feedback.description,
    hasPermanentVote: feedback.hasPermanentVote,
    hasVoted: feedback.hasVoted,
    id: feedback.id,
    status: feedback.status,
    title: feedback.title,
    updatedAt: feedback.updatedAt.toISOString(),
    voteCount: feedback.voteCount,
  };
}

/**
 * Registers the routes that list, submit, and vote on feedback.
 *
 * @param api - API router mounted at the API prefix.
 * @param resolveRuntime - Resolves the user runtime for a request.
 */
export function registerFeedbackRoutes(
  api: OpenAPIHono<ApiEnv>,
  resolveRuntime: ResolveUserRuntime,
) {
  const read = userMiddleware(resolveRuntime, "USER_READ_LIMITER");
  const write = userWriteMiddleware(resolveRuntime);
  const security = [{ ClerkBearer: [] }];
  const writeErrors = {
    400: writeResponses[400],
    413: writeResponses[413],
    429: writeResponses[429],
  };

  for (const [path, operationId, summary, method] of [
    [
      "/feedback",
      "listActiveFeedback",
      "List requested, planned, and in-progress feedback (at most 40; use `search` to narrow)",
      "listActive",
    ],
    [
      "/feedback/completed",
      "listCompletedFeedback",
      "List completed feedback (at most 40; use `search` to narrow)",
      "listCompleted",
    ],
  ] as const)
    api.openapi(
      createRoute({
        method: "get",
        path,
        operationId,
        summary,
        tags: ["Feedback"],
        security,
        middleware: [read],
        request: { query: z.object({ search }) },
        responses: {
          ...ok(z.array(FeedbackSchema), "Matching feedback."),
          ...commonResponses,
        },
      }),
      async (context) => {
        const { services } = context.get("userRuntime");
        const items = await services.feedback[method](
          context.get("userActor").clerkId,
          context.req.valid("query").search,
        );
        return context.json(items.map(toFeedback), 200);
      },
      validationHook,
    );

  api.openapi(
    createRoute({
      method: "get",
      path: "/feedback/mine",
      operationId: "listMyFeedback",
      summary: "List the feedback you submitted",
      description:
        "Leaves out merged, denied, and canceled feedback. Pass `offset` to read the next page while `hasNext` is `true`.",
      tags: ["Feedback"],
      security,
      middleware: [read],
      request: {
        query: z.object({
          offset: z.coerce
            .number()
            .int()
            .min(0)
            .default(0)
            .openapi({ param: { in: "query", name: "offset" } }),
          search,
        }),
      },
      responses: {
        ...ok(
          z
            .object({ hasNext: z.boolean(), items: z.array(FeedbackSchema) })
            .openapi("FeedbackPage"),
          "One page of your feedback.",
        ),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const page = await services.feedback.listMine(
        context.get("userActor").clerkId,
        context.req.valid("query"),
      );
      return context.json(
        { hasNext: page.hasNext, items: page.items.map(toFeedback) },
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "post",
      path: "/feedback/similar",
      operationId: "findSimilarFeedback",
      summary: "Find feedback similar to a proposed title",
      description:
        "Returns up to five possible duplicates. Vote on one of them instead of submitting the same request again.",
      tags: ["Feedback"],
      security,
      middleware: write,
      request: { body: jsonBody(FeedbackTitleBody) },
      responses: {
        ...ok(z.array(FeedbackSchema), "Possible duplicates."),
        ...commonResponses,
        ...writeErrors,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const items = await services.feedback.findDuplicates(
        context.get("userActor").clerkId,
        context.req.valid("json").title,
      );
      return context.json(items.map(toFeedback), 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "post",
      path: "/feedback",
      operationId: "submitFeedback",
      summary: "Submit feedback",
      description:
        "Staff review new feedback before other users see it. Check `POST /feedback/similar` first.",
      tags: ["Feedback"],
      security,
      middleware: write,
      request: { body: jsonBody(FeedbackSubmitBody) },
      responses: {
        201: {
          content: {
            "application/json": {
              schema: z
                .object({ id: z.number().int() })
                .openapi("FeedbackSubmitted"),
            },
          },
          description: "The new feedback ID.",
        },
        422: {
          content: { "application/json": { schema: ErrorSchema } },
          description:
            "You already have 60 open feedback requests (pending, requested, planned, or in progress). `message` is `web.feedback.new.limit`.",
        },
        ...commonResponses,
        ...writeErrors,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      try {
        const created = await services.feedback.submit({
          ...context.req.valid("json"),
          submitterClerkId: context.get("userActor").clerkId,
        });
        return context.json({ id: created.id }, 201);
      } catch (error) {
        if (!(error instanceof FeedbackSubmissionLimitError)) throw error;
        return context.json(
          { error: "unprocessable", message: "web.feedback.new.limit" },
          422,
        );
      }
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "post",
      path: "/feedback/{feedbackId}/vote",
      operationId: "toggleFeedbackVote",
      summary: "Add or remove your vote",
      description:
        "Toggles your vote and returns whether you now have one. A retry undoes the first call, so read `hasVoted`. The submitter's own vote cannot be removed.",
      tags: ["Feedback"],
      security,
      middleware: write,
      request: {
        params: z.object({ feedbackId: idParam("feedbackId") }),
      },
      responses: {
        ...ok(
          z.object({ hasVoted: z.boolean() }).openapi("FeedbackVote"),
          "Whether you have a vote after the change.",
        ),
        404: {
          content: { "application/json": { schema: ErrorSchema } },
          description:
            "The feedback is missing or not open for voting: pending, completed, and closed feedback take no votes.",
        },
        ...commonResponses,
        ...writeErrors,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      try {
        const hasVoted = await services.feedback.toggleVote(
          context.req.valid("param").feedbackId,
          context.get("userActor").clerkId,
        );
        return context.json({ hasVoted }, 200);
      } catch (error) {
        if (!(error instanceof FeedbackStateError)) throw error;
        return context.json({ error: "not_found" }, 404);
      }
    },
    validationHook,
  );
}
