import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  createNoopLogger,
  type Logger,
  loggerValues,
  logLevels,
  parseClientLogEvents,
} from "@package/logger";
import {
  fileTypes,
  fountainPenItemSchema,
  fountainPenNibStateSchema,
  fountainPenSchema,
  hashLogIdentifier,
  nibItemSchema,
  nibSchema,
  type StorageService,
  type UploadActor,
  UploadSessionError,
  uploadManifestSchema,
} from "@package/services";
import { Scalar } from "@scalar/hono-api-reference";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { routePath } from "hono/route";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { clerkWebhookPath } from "./clerk-webhooks.js";
import { registerFeedbackRoutes } from "./feedback-routes.js";
import { linearWebhookPath, linearWebhookSchema } from "./linear-webhooks.js";
import { registerNotificationRoutes } from "./notification-routes.js";
import { registerProductRoutes } from "./product-routes.js";
import { registerPublicRoutes } from "./public-routes.js";
import { registerResourceRoutes } from "./resource-routes.js";
import { registerSettingsRoutes } from "./settings-routes.js";
import { registerTrendsRoutes } from "./trends-routes.js";
import {
  clerkBusy,
  registerUserRoutes,
  type UserRuntime,
} from "./user-routes.js";
import { registerUserWriteRoutes } from "./user-write-routes.js";

/** OpenAPI schema for storage upload error codes. */
const uploadErrorSchema = z.object({
  error: z.string(),
  imageId: z.number().int().positive().optional(),
  sha256: z.string().optional(),
});

/** Versioned prefix for public API routes. */
export const apiPrefix = "/api/v0";
/** Public health-check endpoint. */
export const healthPath = `${apiPrefix}/health`;
/** Health check that reaches the realtime Worker's hub object through the service binding. */
export const realtimeHealthPath = `${apiPrefix}/health/realtime`;
/** WebSocket endpoint that tells a signed-in tab when to refetch notifications. */
export const notificationsLivePath = `${apiPrefix}/notifications/live`;
/** Secret-protected endpoint the web server calls after it stores notifications. */
export const notificationsPushPath = `${apiPrefix}/notifications/push`;
/** WebSocket subprotocol the browser offers and the realtime hub accepts. */
export const liveProtocol = "pocket-trash-notifications";
/** Prefix of the second subprotocol, which carries the browser's Clerk token. */
export const liveTokenPrefix = "bearer.";
/**
 * Header carrying the account's socket tag to the realtime Worker. Matches `apps/realtime`.
 * The tag is a hashed Clerk ID, and the name contains `key` so Workers Logs redacts it.
 */
const liveTagHeader = "x-pocket-trash-live-key";
/** Header carrying the hub name to the realtime Worker. Matches `apps/realtime`. */
const liveHubHeader = "x-pocket-trash-live-hub";
/** Client log-ingestion endpoint. */
export const logsPath = `${apiPrefix}/logs`;
/** Base endpoint for resumable storage sessions. */
export const uploadSessionsPath = `${apiPrefix}/storage/upload-sessions`;
/** Generated OpenAPI document endpoint. */
export const openApiJsonPath = `${apiPrefix}/openapi.json`;
/** Interactive API reference endpoint. */
export const apiDocsPath = `${apiPrefix}/docs`;
/** Unversioned reference path that redirects to the current version. */
export const apiDocsRedirectPath = "/api/docs";
export { clerkWebhookPath, linearWebhookPath };

/** Cloudflare bindings used by the API worker. */
export type ApiBindings = Omit<
  Env,
  | "APP_ENV"
  | "BUNNY_IMAGE_FOLDER_PREFIX"
  | "REALTIME"
  | "REALTIME_HUB"
  | "USER_READ_LIMITER"
  | "USER_WRITE_LIMITER"
  | "LIVE_CONNECT_LIMITER"
  | "API_KEY_IP_LIMITER"
  | "API_KEY_VERIFY_LIMITER"
> & {
  /** Deployment environment name. */
  APP_ENV?: string;
  /** Per-user read limit; requests pass when it is missing. */
  USER_READ_LIMITER?: RateLimit;
  /** Per-user write limit; requests pass when it is missing. */
  USER_WRITE_LIMITER?: RateLimit;
  /**
   * Per-user live-socket connect limit, tight because each connect spends a Durable Object
   * request from the account's shared daily allowance. Connects pass when it is missing.
   */
  LIVE_CONNECT_LIMITER?: RateLimit;
  /**
   * Per-IP limit run before each Clerk API key verification, because Clerk bills every
   * verification. Requests pass when it is missing.
   */
  API_KEY_IP_LIMITER?: RateLimit;
  /**
   * Instance-wide cap on Clerk API key verifications per Cloudflare location, set below
   * Clerk's Backend API limit. Requests pass when it is missing.
   */
  API_KEY_VERIFY_LIMITER?: RateLimit;
  /** Axiom dataset receiving API logs. */
  AXIOM_DATASET?: string;
  /** Optional Axiom edge-ingestion domain. */
  AXIOM_EDGE_DOMAIN?: string;
  /** Axiom ingestion token. */
  AXIOM_TOKEN?: string;
  /** Clerk backend secret key. */
  CLERK_SECRET_KEY?: string;
  /** Secret used to verify Clerk webhook signatures. */
  CLERK_WEBHOOK_SIGNING_SECRET?: string;
  /** KV registry of downstream webhook forwarding targets. */
  CLERK_WEBHOOK_TARGETS?: KVNamespace;
  /** PostgreSQL connection string. */
  DATABASE_URL?: string;
  /**
   * Secret used to pseudonymize erasure subjects.
   * Must match the web value in the same environment and remain stable until all receipts expire.
   */
  ERASURE_HMAC_SECRET?: string;
  /** Console transport output mode. */
  LOGGER?: string;
  /** Deployment identifier attached to logs. */
  LOG_DEPLOYMENT_ID?: string;
  /** Deployment platform attached to logs. */
  LOG_DEPLOYMENT_TARGET?: string;
  /** Minimum emitted log level. */
  LOG_LEVEL?: string;
  /** Shared key accepted by the client log proxy. */
  LOG_PROXY_CLIENT_KEY?: string;
  /** App-bound bearer token used by direct logger notifications. */
  LOGGER_NOTIFICATION_TOKEN?: string;
  /** Discord bot logger intake endpoint. */
  LOGGER_NOTIFICATION_URL?: string;
  /**
   * Secret used to verify Linear webhook signatures.
   * Production uses the production endpoint value; development and preview share the development endpoint value.
   */
  LINEAR_WEBHOOK_SIGNING_SECRET?: string;
  /** Initials required for local webhook forwarding targets. */
  URL_INITIALS?: string;
  /** Bunny API key used for pull-zone operations. */
  BUNNY_API_KEY?: string;
  /** Public Bunny CDN base URL. */
  BUNNY_CDN_BASE_URL?: string;
  /** Bunny token-authentication key. */
  BUNNY_CDN_TOKEN_KEY?: string;
  /** Object prefix for resource files. */
  BUNNY_RESOURCE_FOLDER_PREFIX?: string;
  /** Object prefix for image files. */
  BUNNY_IMAGE_FOLDER_PREFIX?: string;
  /** Bunny storage-zone access key. */
  BUNNY_STORAGE_ACCESS_KEY?: string;
  /** Bunny storage API endpoint. */
  BUNNY_STORAGE_ENDPOINT?: string;
  /** Bunny storage-zone name. */
  BUNNY_STORAGE_ZONE_NAME?: string;
  /** Bunny pull-zone identifier. */
  BUNNY_PULL_ZONE_ID?: string;
  /** Shared secret the web server sends to the push endpoint. Must match the web value. */
  NOTIFICATION_PUSH_SECRET?: string;
  /** Service binding to the realtime Worker's RPC entrypoint. */
  REALTIME?: {
    /**
     * Forwards an authenticated socket upgrade to its hub.
     *
     * @param request - Upgrade request with the hub and user headers.
     * @returns The hub's upgrade response.
     */
    fetch(request: Request): Promise<Response>;
    /**
     * Tells the target's open tabs in one hub to refetch.
     *
     * @param hub - Hub object name.
     * @param target - Accounts to reach, or everyone.
     * @returns How many sockets got the message.
     */
    push(hub: string, target: NotificationPushTarget): Promise<number>;
    /**
     * Checks one hub object.
     *
     * @param hub - Hub object name.
     * @returns The hub name the object saved on its first call.
     */
    health(hub: string): Promise<{
      /** Hub name the object saved on its first call. */
      hub: string;
    }>;
  };
  /** Realtime hub object name; each API preview uses `pr-<number>`. */
  REALTIME_HUB?: string;
};

/** Per-request logging configuration. */
type RuntimeConfig = {
  /** Shared key accepted by the client log proxy. */
  clientLogKey?: string;
  /** API request logger. */
  logger: Logger;
};

/** Injectable API application dependencies. */
type AppDependencies = {
  /**
   * Resolves request logging configuration from environment bindings.
   *
   * @param bindings - Cloudflare request bindings.
   * @returns Request logging configuration.
   */
  getRuntimeConfig?: (
    bindings: ApiBindings,
  ) => Promise<RuntimeConfig> | RuntimeConfig;
  /** Fixed request logging configuration used by tests. */
  runtimeConfig?: RuntimeConfig;
  /**
   * Resolves storage upload dependencies from environment bindings.
   *
   * @param bindings - Cloudflare request bindings.
   * @returns Upload runtime for the request.
   */
  getUploadRuntime?: (
    bindings: ApiBindings,
  ) => Promise<UploadRuntime> | UploadRuntime;
  /** Fixed upload runtime used by tests. */
  uploadRuntime?: UploadRuntime;
  /**
   * Resolves the user-route runtime from environment bindings.
   *
   * @param bindings - Cloudflare request bindings.
   * @returns User-route runtime for the request.
   */
  getUserRuntime?: (
    bindings: ApiBindings,
  ) => Promise<UserRuntime> | UserRuntime;
  /** Fixed user-route runtime used by tests. */
  userRuntime?: UserRuntime;
  /**
   * Resolves the Clerk webhook runtime for a request.
   *
   * @param bindings - Request environment bindings.
   * @returns The request's Clerk webhook runtime.
   */
  getClerkWebhookRuntime?: (
    bindings: ApiBindings,
  ) => Promise<ClerkWebhookRuntime> | ClerkWebhookRuntime;
  /** Fixed Clerk webhook runtime used by tests. */
  clerkWebhookRuntime?: ClerkWebhookRuntime;
  /**
   * Resolves the Linear webhook runtime for a request.
   *
   * @param bindings - Request environment bindings.
   * @returns The request's Linear webhook runtime.
   */
  getLinearWebhookRuntime?: (
    bindings: ApiBindings,
  ) => Promise<LinearWebhookRuntime> | LinearWebhookRuntime;
  /** Fixed Linear webhook runtime used by tests. */
  linearWebhookRuntime?: LinearWebhookRuntime;
  /**
   * Resolves live-notification socket authentication.
   *
   * @param bindings - Request environment bindings.
   * @returns The request's live runtime.
   */
  getLiveRuntime?: (bindings: ApiBindings) => LiveRuntime;
  /** Fixed live runtime used by tests. */
  liveRuntime?: LiveRuntime;
};

/** Who a notification push reaches. */
export type NotificationPushTarget =
  | {
      /** Every open tab. */
      type: "everyone";
    }
  | {
      /** Only these accounts' open tabs. */
      type: "users";
      /** The accounts' socket tags: hashed Clerk IDs. */
      tags: string[];
    };

/** Authenticates live-notification sockets. */
export type LiveRuntime = {
  /**
   * Verifies a Clerk token for a socket from an allowed web origin.
   *
   * @param request - Upgrade request, for its origin.
   * @param token - Clerk session token from the socket protocol header.
   * @returns The account's Clerk ID, `null` when the token, origin, or account is not valid, or
   *   `"rate_limited"` when the account connected too often.
   */
  authenticate(
    request: Request,
    token: string,
  ): Promise<string | "rate_limited" | null>;
  /**
   * Accepts the socket only to close it with code 4401, so the browser can tell a sign-in
   * failure from a network drop and stop reconnecting.
   *
   * @returns The closing socket response.
   */
  reject(): Response;
};

/** Runtime capable of handling Clerk webhook requests. */
export type ClerkWebhookRuntime = {
  /** Expected initials for a local webhook target. */
  expectedInitials?: string;
  /**
   * Handles a Clerk webhook request.
   *
   * @param request - Incoming webhook request.
   * @param targetKind - Webhook target environment.
   * @returns The webhook response.
   */
  handle(request: Request, targetKind: "local" | "primary"): Promise<Response>;
};

/** Runtime capable of handling Linear webhook requests. */
export type LinearWebhookRuntime = {
  /** Expected initials for a local webhook target. */
  expectedInitials?: string;
  /**
   * Handles a Linear webhook request.
   *
   * @param request - Incoming webhook request.
   * @param targetKind - Webhook target environment.
   * @returns The webhook response.
   */
  handle(request: Request, targetKind: "local" | "primary"): Promise<Response>;
};

/** Per-user rate limit binding names. */
export type UserLimiter =
  | "USER_READ_LIMITER"
  | "USER_WRITE_LIMITER"
  | "LIVE_CONNECT_LIMITER";

/** The per-user limit a request counts against, and its route for logs. */
export type UserLimit = {
  /** Limit binding to count against. */
  limiter: UserLimiter;
  /** Route pattern, such as `/api/v0/storage/upload-sessions`. */
  route: string;
};

/** Authentication, origin policy, logging, and storage operations for upload routes. */
export type UploadRuntime = {
  /** Optional upload logger used for request flushing. */
  logger?: Logger;
  /**
   * Authenticates an upload request, counts it against a per-user limit when
   * one is given, and verifies the account is active.
   *
   * @param request - Incoming upload request.
   * @param limit - Optional per-user limit, checked after the token and before the account.
   * @returns Authenticated actor, `null` for a rejected credential, origin, or erasing or banned account, `"rate_limited"`, or `"clerk_busy"` when API key verification is throttled.
   * @rejects When authentication infrastructure fails, such as the database, Clerk key loading, or API key verification.
   */
  authenticate(
    request: Request,
    limit?: UserLimit,
  ): Promise<UploadActor | "rate_limited" | "clerk_busy" | null>;
  /**
   * Releases request-scoped resources such as the database pool.
   *
   * @returns Completion after the resources close.
   */
  close?(): Promise<void>;
  /**
   * Checks whether an origin may call upload routes.
   *
   * @param origin - Request origin URL.
   * @returns Whether the origin is allowed for the deployment.
   */
  isAllowedOrigin(origin: string): boolean;
  /** Storage session service. */
  service: StorageService;
};

/** Request bindings and variables shared by API routes and their middleware. */
export type ApiEnv = {
  /** Cloudflare environment bindings. */
  Bindings: ApiBindings;
  /** Request-local state. */
  Variables: {
    /** Authenticated storage runtime attached by upload middleware. */
    uploadRuntime: UploadRuntime;
    /** Signed-in user, always with role `user`, attached by user-route middleware. */
    userActor: UploadActor;
    /** User-route runtime attached by user-route middleware. */
    userRuntime: UserRuntime;
  };
};

/**
 * Wraps a schema as OpenAPI JSON response content.
 *
 * @param schema - Response body schema.
 * @returns OpenAPI content map for `application/json`.
 */
const jsonContent = (schema: z.ZodType) => ({
  "application/json": { schema },
});

/** OpenAPI schema returned by the health endpoint. */
const HealthResponseSchema = z
  .object({
    ok: z.boolean().openapi({ example: true }),
    service: z.string().openapi({ example: "api" }),
  })
  .openapi("HealthResponse");

/** OpenAPI schema returned by the realtime health endpoint. */
const RealtimeHealthResponseSchema = z
  .object({
    hub: z.string().openapi({ example: "main" }),
    ok: z.boolean().openapi({ example: true }),
    service: z.string().openapi({ example: "realtime" }),
  })
  .openapi("RealtimeHealthResponse");

/** OpenAPI schema for a caller-visible API error. */
const ErrorResponseSchema = z
  .object({
    error: z.string().openapi({ example: "Expected a JSON request body." }),
  })
  .openapi("ErrorResponse");

/** Deployed worker response for an unhandled infrastructure or handler failure. */
const internalErrorResponse = {
  description: "An unhandled runtime, service, or logging failure occurred.",
  content: jsonContent(ErrorResponseSchema),
};

/** OpenAPI response for a user over a per-user rate limit. */
const rateLimitedResponse = {
  description:
    "The per-user limit, or for API keys the per-IP limit, was reached. Retry after the `Retry-After` seconds.",
  headers: z.object({ "retry-after": z.string().openapi({ example: "60" }) }),
  content: jsonContent(ErrorResponseSchema),
};

/** Response when Clerk's own rate limit stops an API key verification. */
const clerkBusyResponse = {
  description:
    "API key verification is throttled, by the shared cap or by Clerk. Retry after the `Retry-After` seconds.",
  headers: z.object({ "retry-after": z.string().openapi({ example: "10" }) }),
  content: jsonContent(ErrorResponseSchema),
};

/** Optional audit reason accepted when deleting a storage attachment. */
const DeleteFileRequestSchema = z.object({
  reason: z.string().trim().max(1000).optional(),
});

/** Bearer credentials required by storage routes. */
const storageSecurity = [{ ClerkBearer: [] }];

/** Session identifier shared by upload and completion operations. */
const sessionParams = z.object({ sessionId: z.uuid() });

/** Successful session reservation and its ordered file upload descriptors. */
const UploadSessionResponseSchema = z
  .object({
    id: z.uuid(),
    expiresAt: z.iso.datetime(),
    uploads: z.array(
      uploadManifestSchema.shape.files.element
        .omit({ sha256: true })
        .extend({ id: z.uuid() }),
    ),
  })
  .openapi("UploadSessionResponse");

/** Identity returned when an upload session completes, including retries. */
const UploadCompletionResponseSchema = z
  .union([
    z.object({
      resourceId: z.number().int().positive(),
      version: z.number().int().positive(),
    }),
    z.object({ targetId: z.number().int().positive() }),
  ])
  .openapi("UploadCompletionResponse");

/** Validates one structured client log event. */
const ClientLogEventSchema = z
  .object({
    app: z.string().min(1).max(64),
    attributes: z.record(z.string(), z.unknown()).optional(),
    context: z.record(z.string(), z.unknown()).optional(),
    deploymentId: z.string().min(1).max(64).optional(),
    deploymentTarget: z.string().min(1).max(64).optional(),
    environment: z.string().min(1).max(64),
    eventId: z.string().min(1).max(200),
    error: z.record(z.string(), z.unknown()).optional(),
    level: z.enum(logLevels),
    message: z.string().min(1).max(500),
    rawPayload: z.unknown().optional(),
    timestamp: z.string().optional(),
  })
  .openapi("ClientLogEvent");

/** Accepts one event, an event array, or an event-envelope for log ingestion. */
const ClientLogRequestSchema = z
  .union([
    ClientLogEventSchema,
    z
      .array(ClientLogEventSchema)
      .min(1)
      .max(loggerValues.logProxy.maxBatchSize),
    z.object({
      events: z
        .array(ClientLogEventSchema)
        .min(1)
        .max(loggerValues.logProxy.maxBatchSize),
    }),
  ])
  .openapi("ClientLogRequest");

/** OpenAPI health-check route definition. */
const HealthRoute = createRoute({
  method: "get",
  path: "/health",
  operationId: "getHealth",
  summary: "Check API health",
  tags: ["Health"],
  responses: {
    200: {
      description: "The API service is healthy.",
      content: jsonContent(HealthResponseSchema),
    },
  },
});

/** OpenAPI realtime health-check route definition. */
const RealtimeHealthRoute = createRoute({
  method: "get",
  path: "/health/realtime",
  operationId: "getRealtimeHealth",
  summary: "Check the realtime Worker",
  description:
    "Reaches this deployment's hub object through the API's service binding. The realtime Worker has no public URL. Each API isolate reuses a result for up to one minute.",
  tags: ["Health"],
  responses: {
    200: {
      description:
        "The hub object answered with the hub name it saved on its first call.",
      content: jsonContent(RealtimeHealthResponseSchema),
    },
    500: internalErrorResponse,
    503: {
      description: "This deployment has no realtime binding.",
      content: jsonContent(ErrorResponseSchema),
    },
  },
});

/** OpenAPI schema for a notification push. */
const NotificationPushSchema = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("everyone") }),
    z.object({
      clerkIds: z.array(z.string().min(1)).min(1).max(100),
      type: z.literal("users"),
    }),
  ])
  .openapi("NotificationPush");

/** OpenAPI notification push route definition. */
const NotificationPushRoute = createRoute({
  method: "post",
  path: "/notifications/push",
  operationId: "pushNotifications",
  summary: "Tell open tabs to refetch notifications",
  "x-internal": true,
  description:
    "Called by the web server after it stores notifications. Sends a refetch signal to the target accounts' open tabs; the signal carries no notification content.",
  tags: ["Notifications"],
  request: {
    headers: z.object({
      // Optional so a missing header reaches the handler and gets 401, not a validation 400.
      authorization: z
        .string()
        .optional()
        .openapi({ description: "`Bearer` and NOTIFICATION_PUSH_SECRET." }),
    }),
    body: { required: true, content: jsonContent(NotificationPushSchema) },
  },
  responses: {
    200: {
      description: "The hub sent the signal to this many open sockets.",
      content: jsonContent(
        z.object({ delivered: z.number().int().nonnegative() }),
      ),
    },
    400: {
      description: "The body is not a valid push target.",
      content: jsonContent(ErrorResponseSchema),
    },
    401: {
      description: "The push secret is missing or wrong.",
      content: jsonContent(ErrorResponseSchema),
    },
    500: internalErrorResponse,
    503: {
      description: "This deployment has no push secret or realtime binding.",
      content: jsonContent(ErrorResponseSchema),
    },
  },
});

/**
 * Compares two secrets in constant time.
 *
 * @param given - Value the caller sent.
 * @param expected - Configured value.
 * @returns Whether the values match.
 */
async function secretsMatch(given: string, expected: string) {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all(
    [given, expected].map(
      async (value) =>
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", encoder.encode(value)),
        ),
    ),
  );
  let difference = 0;
  for (let index = 0; index < 32; index++)
    difference |= (a?.[index] ?? 0) ^ (b?.[index] ?? 0);
  return difference === 0;
}

/**
 * Creates the API application.
 *
 * @param dependencies - Optional runtime dependencies.
 * @returns The configured API application.
 */
export function createApp(dependencies: AppDependencies = {}) {
  /** Recent realtime health results by hub, kept for this isolate. */
  const realtimeHealth = new Map<
    string,
    {
      /** Epoch milliseconds after which the result is stale. */
      expiresAt: number;
      /** Hub name the hub object saved. */
      hub: string;
    }
  >();
  const app = new OpenAPIHono<ApiEnv>();
  const api = new OpenAPIHono<ApiEnv>();

  api.openapi(HealthRoute, (context) =>
    context.json({ ok: true, service: "api" }, 200),
  );

  api.openapi(RealtimeHealthRoute, async (context) => {
    const realtime = context.env?.REALTIME;
    if (!realtime) {
      return context.json({ error: "Realtime is not configured." }, 503);
    }
    const requestedHub = context.env.REALTIME_HUB ?? "main";
    const cached = realtimeHealth.get(requestedHub);
    if (cached && cached.expiresAt > Date.now())
      return context.json(
        { hub: cached.hub, ok: true, service: "realtime" },
        200,
      );
    const { hub } = await realtime.health(requestedHub);
    // Anonymous callers reach this route, so each isolate spends at most one Durable Object request a minute.
    realtimeHealth.set(requestedHub, { expiresAt: Date.now() + 60_000, hub });
    return context.json({ hub, ok: true, service: "realtime" }, 200);
  });

  api.get("/notifications/live", async (context) => {
    if (context.req.header("upgrade")?.toLowerCase() !== "websocket")
      return context.json({ error: "Expected a WebSocket upgrade." }, 426);
    const protocols = (context.req.header("sec-websocket-protocol") ?? "")
      .split(",")
      .map((protocol) => protocol.trim());
    const token = protocols
      .find((protocol) => protocol.startsWith(liveTokenPrefix))
      ?.slice(liveTokenPrefix.length);
    if (!protocols.includes(liveProtocol) || !token)
      return context.json({ error: "Expected the live protocol." }, 400);
    const realtime = context.env?.REALTIME;
    const runtime =
      dependencies.getLiveRuntime?.(context.env) ?? dependencies.liveRuntime;
    if (!realtime || !runtime)
      return context.json({ error: "Realtime is not configured." }, 503);
    const clerkId = await runtime.authenticate(context.req.raw, token);
    // A plain 429 reads as a dropped connection, so the browser retries later; 4401 would stop it.
    if (clerkId === "rate_limited")
      return context.json({ error: "rate_limited" }, 429, {
        "retry-after": "60",
      });
    if (!clerkId) return runtime.reject();
    // A fresh request, so the token never reaches the realtime Worker.
    return await realtime.fetch(
      new Request("https://realtime.internal/live", {
        headers: {
          [liveHubHeader]: context.env.REALTIME_HUB ?? "main",
          [liveTagHeader]: hashLogIdentifier(clerkId),
          upgrade: "websocket",
        },
      }),
    );
  });

  api.openAPIRegistry.registerPath({
    method: "get",
    path: "/notifications/live",
    operationId: "connectNotificationsLive",
    summary: "Open a live notification socket",
    description: `Session token only. WebSocket upgrade. Offer the \`${liveProtocol}\` subprotocol and a second \`${liveTokenPrefix}<Clerk session token>\` subprotocol; the token never goes in the URL. The socket only sends \`refetch\` or \`refetch-spread\`, and answers a client \`ping\` with \`pong\`; any other client message closes it with 1008. A rejected token closes the socket with code 4401.`,
    tags: ["Notifications"],
    request: {
      headers: z.object({
        "sec-websocket-protocol": z.string(),
        upgrade: z.literal("websocket"),
      }),
    },
    responses: {
      101: { description: "The socket is open, or closes at once with 4401." },
      429: {
        description:
          "The account opened more than 10 sockets in the last minute (JSON body), or already holds 100 open sockets (empty body from the realtime hub).",
      },
      400: {
        description: "The live subprotocols are missing.",
        content: jsonContent(ErrorResponseSchema),
      },
      426: {
        description: "The request is not a WebSocket upgrade.",
        content: jsonContent(ErrorResponseSchema),
      },
      503: {
        description:
          "This deployment has no realtime binding (JSON body), or the realtime hub is full (empty body).",
      },
    },
  });

  api.openapi(NotificationPushRoute, async (context) => {
    const secret = context.env?.NOTIFICATION_PUSH_SECRET;
    const realtime = context.env?.REALTIME;
    if (!secret || !realtime)
      return context.json({ error: "Push is not configured." }, 503);
    const authorization = context.req.header("authorization") ?? "";
    if (!(await secretsMatch(authorization, `Bearer ${secret}`)))
      return context.json({ error: "Unauthorized." }, 401);
    const body = NotificationPushSchema.parse(context.req.valid("json"));
    const delivered = await realtime.push(
      context.env.REALTIME_HUB ?? "main",
      body.type === "everyone"
        ? body
        : { tags: body.clerkIds.map(hashLogIdentifier), type: "users" },
    );
    return context.json({ delivered }, 200);
  });

  api.post("/webhooks/clerk", async (context) => {
    const runtime = await requireClerkWebhookRuntime(dependencies, context.env);
    return await runtime.handle(context.req.raw, "primary");
  });

  api.post("/webhooks/clerk/:initials", async (context) => {
    const runtime = await requireClerkWebhookRuntime(dependencies, context.env);
    const initials = context.req.param("initials").toUpperCase();
    if (!runtime.expectedInitials || initials !== runtime.expectedInitials) {
      return context.body(null, 404);
    }
    return await runtime.handle(context.req.raw, "local");
  });

  api.post("/webhooks/linear", async (context) => {
    const runtime = await requireLinearWebhookRuntime(
      dependencies,
      context.env,
    );
    return await runtime.handle(context.req.raw, "primary");
  });

  api.post("/webhooks/linear/:initials", async (context) => {
    const runtime = await requireLinearWebhookRuntime(
      dependencies,
      context.env,
    );
    const initials = context.req.param("initials").toUpperCase();
    if (!runtime.expectedInitials || initials !== runtime.expectedInitials) {
      return context.body(null, 404);
    }
    return await runtime.handle(context.req.raw, "local");
  });

  api.openAPIRegistry.registerPath({
    method: "post",
    path: "/logs",
    operationId: "createClientLogs",
    summary: "Accept client log events",
    "x-internal": true,
    tags: ["Logs"],
    request: {
      headers: z.object({
        [loggerValues.logProxy.clientKeyHeader]: z.string().optional().openapi({
          description: "Must match LOG_PROXY_CLIENT_KEY when configured.",
        }),
      }),
      body: {
        required: true,
        content: jsonContent(ClientLogRequestSchema),
      },
    },
    responses: {
      200: {
        description: "The client log events were accepted.",
        content: jsonContent(
          z.object({ accepted: z.number().int().nonnegative() }),
        ),
      },
      400: {
        description: "The request body was not valid log event data.",
        content: jsonContent(ErrorResponseSchema),
      },
      401: {
        description: "The configured client log key did not match.",
        content: jsonContent(ErrorResponseSchema),
      },
      500: internalErrorResponse,
    },
  });

  api.post("/logs", async (context) => {
    const runtime = (await dependencies.getRuntimeConfig?.(context.env)) ??
      dependencies.runtimeConfig ?? {
        logger: createNoopLogger(),
      };

    if (
      runtime.clientLogKey &&
      context.req.header(loggerValues.logProxy.clientKeyHeader) !==
        runtime.clientLogKey
    ) {
      return context.json({ error: "Invalid log client key." }, 401);
    }

    let body: unknown;
    try {
      body = await context.req.json();
    } catch {
      return context.json({ error: "Expected a JSON request body." }, 400);
    }

    const events = parseClientLogEvents(body);
    if (!events.ok) {
      return context.json({ error: events.error }, 400);
    }

    const receivedAt = new Date().toISOString();
    const userAgent = context.req.header("user-agent");

    for (const event of events.value) {
      runtime.logger.forward(event, {
        attributes: {
          originalTimestamp: event.timestamp,
          receivedAt,
          source: loggerValues.logProxy.source,
          ...(userAgent ? { userAgent } : {}),
        },
      });
    }

    await runtime.logger.flush();
    return context.json({ accepted: events.value.length });
  });

  /**
   * Configures storage requests and serves preflight before authentication.
   *
   * @param context - Storage request context.
   * @param next - Next handler for non-preflight requests.
   * @returns Empty preflight response, or completion of the next handler.
   * @rejects When runtime resolution, the handler, or logger flushing fails.
   */
  const storageMiddleware: MiddlewareHandler<ApiEnv> = async (
    context,
    next,
  ) => {
    const runtime = await resolveUploadRuntime(dependencies, context.env);
    if (runtime) context.set("uploadRuntime", runtime);
    const origin = context.req.header("origin");
    if (origin && runtime?.isAllowedOrigin(origin)) {
      context.header("access-control-allow-origin", origin);
      context.header("access-control-expose-headers", "retry-after");
      context.header("vary", "Origin");
    }
    if (context.req.method === "OPTIONS") {
      context.header(
        "access-control-allow-headers",
        "authorization, content-type",
      );
      context.header(
        "access-control-allow-methods",
        "DELETE, POST, PUT, OPTIONS",
      );
      return context.body(null, 204);
    }
    try {
      await next();
    } finally {
      try {
        await runtime?.logger?.flush();
      } finally {
        await runtime?.close?.();
      }
    }
  };
  api.options("/storage/*", storageMiddleware);
  api.post("/storage/upload-sessions", storageMiddleware, async (context) => {
    const runtime = requireUploadRuntime(context.get("uploadRuntime"));
    const actor = await authenticateUpload(context, runtime, true);
    if (actor instanceof Response) return actor;
    const parsed = uploadManifestSchema.safeParse(
      await context.req.json().catch(() => null),
    );
    if (!parsed.success) return context.json({ error: "invalid_request" }, 400);
    try {
      return context.json(
        await runtime.service.create(parsed.data, actor),
        201,
      );
    } catch (error) {
      return uploadErrorResponse(context, error);
    }
  });
  api.put(
    "/storage/upload-sessions/:sessionId/files/:fileId",
    storageMiddleware,
    async (context) => {
      const runtime = requireUploadRuntime(context.get("uploadRuntime"));
      const actor = await authenticateUpload(context, runtime, false);
      if (actor instanceof Response) return actor;
      const { sessionId, fileId } = context.req.param();
      if (
        !z.string().uuid().safeParse(sessionId).success ||
        !z.string().uuid().safeParse(fileId).success
      )
        return context.json({ error: "invalid_request" }, 400);
      try {
        await runtime.service.upload(sessionId, fileId, actor, context.req.raw);
        return context.body(null, 204);
      } catch (error) {
        return uploadErrorResponse(context, error);
      }
    },
  );
  api.post(
    "/storage/upload-sessions/:sessionId/complete",
    storageMiddleware,
    async (context) => {
      const runtime = requireUploadRuntime(context.get("uploadRuntime"));
      const actor = await authenticateUpload(context, runtime, false);
      if (actor instanceof Response) return actor;
      const sessionId = context.req.param("sessionId");
      if (!z.string().uuid().safeParse(sessionId).success)
        return context.json({ error: "invalid_request" }, 400);
      try {
        return context.json(
          await runtime.service.completeUpload(sessionId, actor),
        );
      } catch (error) {
        return uploadErrorResponse(context, error);
      }
    },
  );
  api.delete(
    "/storage/file/:fileType/:fileId",
    storageMiddleware,
    async (context) => {
      const runtime = requireUploadRuntime(context.get("uploadRuntime"));
      const actor = await authenticateUpload(context, runtime, true);
      if (actor instanceof Response) return actor;
      const type = z.enum(fileTypes).safeParse(context.req.param("fileType"));
      const fileId = Number(context.req.param("fileId"));
      if (!type.success || !Number.isSafeInteger(fileId) || fileId <= 0)
        return context.json({ error: "invalid_request" }, 400);
      try {
        const body = await context.req.json().catch(() => ({}));
        const parsed = DeleteFileRequestSchema.safeParse(body);
        if (!parsed.success)
          return context.json({ error: "invalid_request" }, 400);
        await runtime.service.deleteFile({
          fileType: type.data,
          fileId,
          actor,
          reason: parsed.data.reason,
        });
        return context.body(null, 204);
      } catch (error) {
        return uploadErrorResponse(context, error);
      }
    },
  );
  api.openAPIRegistry.registerPath({
    method: "post",
    path: "/storage/upload-sessions",
    operationId: "createUploadSession",
    summary: "Create an upload session",
    tags: ["Storage"],
    security: storageSecurity,
    request: {
      body: { required: true, content: jsonContent(uploadManifestSchema) },
    },
    responses: {
      201: {
        description: "The upload session was created.",
        content: jsonContent(UploadSessionResponseSchema),
      },
      400: {
        description: "The upload declaration was invalid.",
        content: jsonContent(uploadErrorSchema),
      },
      401: {
        description: "Authentication is required.",
        content: jsonContent(uploadErrorSchema),
      },
      404: {
        description: "The upload target was not found.",
        content: jsonContent(uploadErrorSchema),
      },
      409: {
        description:
          "An active upload or duplicate image conflicts with this declaration.",
        content: jsonContent(uploadErrorSchema),
      },
      429: rateLimitedResponse,
      500: internalErrorResponse,
      503: clerkBusyResponse,
    },
  });

  api.openAPIRegistry.register(
    "FountainPenDetails",
    z.object(fountainPenSchema.shape),
  );
  api.openAPIRegistry.register(
    "FountainPenNibState",
    z.discriminatedUnion("mode", fountainPenNibStateSchema.options),
  );
  api.openAPIRegistry.register(
    "FountainPenItem",
    z.object(fountainPenItemSchema.shape),
  );
  api.openAPIRegistry.register("NibDetails", z.object(nibSchema.shape));
  api.openAPIRegistry.register("NibItem", z.object(nibItemSchema.shape));
  api.openAPIRegistry.registerComponent("securitySchemes", "ClerkBearer", {
    type: "http",
    scheme: "bearer",
    description:
      "A Clerk session token from the web app, sent with the web app's `Origin`, or a Clerk user API key (`ak_…`), which ignores `Origin`. A key acts as its user with the regular user role and is rejected for a banned account. Storage also checks account activity and ownership or editor permissions.",
  });
  for (const header of [
    "svix-id",
    "svix-timestamp",
    "svix-signature",
    "linear-signature",
  ]) {
    api.openAPIRegistry.registerComponent("securitySchemes", header, {
      type: "apiKey",
      in: "header",
      name: header,
      description:
        "Provider signature metadata verified against the unchanged raw request body.",
    });
  }
  for (const provider of ["clerk", "linear"] as const) {
    for (const local of [false, true]) {
      api.openAPIRegistry.registerPath({
        method: "post",
        path: `/webhooks/${provider}${local ? "/{initials}" : ""}`,
        operationId: `${provider}${local ? "Local" : "Primary"}Webhook`,
        "x-internal": true,
        summary: `Receive ${provider === "clerk" ? "Clerk" : "Linear"} ${local ? "local forwarded" : "primary"} webhook deliveries`,
        description:
          provider === "linear"
            ? "Verifies the raw body with HMAC-SHA256 and rejects timestamps more than 60 seconds from server time."
            : "Verifies Clerk deliveries with Svix before synchronizing users or account erasure.",
        tags: ["Webhooks"],
        security:
          provider === "clerk"
            ? [{ "svix-id": [], "svix-timestamp": [], "svix-signature": [] }]
            : [{ "linear-signature": [] }],
        request: {
          ...(local
            ? {
                params: z.object({
                  initials: z.string().openapi({
                    description:
                      "Case-insensitive initials matching URL_INITIALS; other values return 404.",
                  }),
                }),
              }
            : {}),
          ...(provider === "linear"
            ? {
                headers: z.object({ "linear-delivery": z.string().optional() }),
              }
            : {}),
          body: {
            required: true,
            content: jsonContent(
              provider === "linear"
                ? linearWebhookSchema
                : z
                    .object({
                      type: z.string(),
                      data: z.record(z.string(), z.unknown()),
                    })
                    .passthrough(),
            ),
          },
        },
        responses: {
          [provider === "clerk" ? 204 : 200]: {
            description:
              "The signed delivery was processed. The response body is empty.",
          },
          400: {
            description:
              provider === "clerk"
                ? "Webhook verification failed."
                : "The signed payload or event date was invalid.",
          },
          ...(provider === "linear"
            ? {
                401: {
                  description:
                    "Signature verification or replay protection failed.",
                },
              }
            : {}),
          ...(local
            ? {
                404: {
                  description: "The initials did not match the local target.",
                },
              }
            : {}),
          500: {
            description:
              "Webhook runtime configuration, processing, or forwarding failed; processing failures return an empty body.",
            content: jsonContent(ErrorResponseSchema),
          },
        },
      });
    }
  }
  api.openAPIRegistry.registerPath({
    method: "put",
    path: "/storage/upload-sessions/{sessionId}/files/{fileId}",
    operationId: "uploadSessionFile",
    summary: "Upload reserved file bytes",
    tags: ["Storage"],
    security: storageSecurity,
    description:
      "Uploads exactly the declared content type, length, and SHA-256 digest. Retrying a stored file or completed session succeeds without another write.",
    request: {
      params: sessionParams.extend({ fileId: z.uuid() }),
      headers: z.object({
        "content-length": z.string().optional().openapi({
          description:
            "Exact declared byte count; required before the first upload.",
        }),
        "content-type": z.string().optional().openapi({
          description:
            "Must match the manifest contentType; required before the first upload.",
        }),
      }),
      body: {
        required: false,
        description:
          "Exact declared bytes are required for the first upload; retries may omit the body.",
        content: { "*/*": { schema: { type: "string", format: "binary" } } },
      },
    },
    responses: {
      204: {
        description:
          "The file was stored or already uploaded; the response body is empty.",
      },
      400: {
        description: "Parameters, type, length, or digest were invalid.",
        content: jsonContent(uploadErrorSchema),
      },
      401: {
        description: "Authentication is required.",
        content: jsonContent(uploadErrorSchema),
      },
      404: {
        description: "An owned session or its reserved file was not found.",
        content: jsonContent(uploadErrorSchema),
      },
      409: {
        description: "The session expired.",
        content: jsonContent(uploadErrorSchema),
      },
      411: {
        description: "A valid content-length header is required.",
        content: jsonContent(uploadErrorSchema),
      },
      502: {
        description: "Object storage rejected the upload.",
        content: jsonContent(uploadErrorSchema),
      },
      500: internalErrorResponse,
      429: rateLimitedResponse,
      503: clerkBusyResponse,
    },
  });
  api.openAPIRegistry.registerPath({
    method: "post",
    path: "/storage/upload-sessions/{sessionId}/complete",
    operationId: "completeUploadSession",
    summary: "Complete an upload session",
    tags: ["Storage"],
    security: storageSecurity,
    description:
      "Attaches uploaded files atomically. Retrying a completed session returns its recorded identity.",
    request: { params: sessionParams },
    responses: {
      200: {
        description: "The upload completed or was already completed.",
        content: jsonContent(UploadCompletionResponseSchema),
      },
      400: {
        description: "The session identifier or stored payload was invalid.",
        content: jsonContent(uploadErrorSchema),
      },
      401: {
        description: "Authentication is required.",
        content: jsonContent(uploadErrorSchema),
      },
      404: {
        description: "An owned session was not found.",
        content: jsonContent(uploadErrorSchema),
      },
      409: {
        description: "The session expired or uploads are incomplete.",
        content: jsonContent(uploadErrorSchema),
      },
      500: internalErrorResponse,
      429: rateLimitedResponse,
      503: clerkBusyResponse,
    },
  });
  api.openAPIRegistry.registerPath({
    method: "delete",
    path: "/storage/file/{fileType}/{fileId}",
    operationId: "deleteStorageFile",
    summary: "Delete an authorized file attachment",
    tags: ["Storage"],
    security: storageSecurity,
    request: {
      params: z.object({
        fileType: z.enum(fileTypes),
        fileId: z.string().openapi({
          description:
            "Positive safe integer identifying the persisted attachment.",
        }),
      }),
      body: {
        required: false,
        content: jsonContent(DeleteFileRequestSchema),
      },
    },
    responses: {
      204: {
        description:
          "The attachment was removed and object cleanup was queued; the response body is empty.",
      },
      400: {
        description:
          "Parameters or reason were invalid, or the final file/image cannot be removed.",
        content: jsonContent(uploadErrorSchema),
      },
      401: {
        description: "Authentication is required.",
        content: jsonContent(uploadErrorSchema),
      },
      404: {
        description: "The attachment or its target was not found.",
        content: jsonContent(uploadErrorSchema),
      },
      429: rateLimitedResponse,
      500: internalErrorResponse,
      503: clerkBusyResponse,
    },
  });
  api.openAPIRegistry.registerPath({
    method: "options",
    path: "/storage/{path}",
    operationId: "storagePreflight",
    summary: "Serve storage CORS preflight",
    description:
      "The path parameter is a greedy tail including slashes. Preflight also responds for unknown storage paths and requires no authentication. Allowed origins receive access-control-allow-origin and Vary: Origin.",
    tags: ["Storage"],
    "x-hono-path": `${apiPrefix}/storage/*`,
    request: {
      params: z.object({
        path: z.string().openapi({
          description: "Remaining storage path, including embedded slashes.",
        }),
      }),
      headers: z.object({ origin: z.string().optional() }),
    },
    responses: {
      204: {
        description: "Empty preflight response.",
        headers: {
          "access-control-allow-headers": {
            schema: { type: "string", const: "authorization, content-type" },
          },
          "access-control-allow-methods": {
            schema: { type: "string", const: "DELETE, POST, PUT, OPTIONS" },
          },
          "access-control-allow-origin": {
            schema: { type: "string" },
            description: "Included only for an allowed origin.",
          },
          vary: {
            schema: { type: "string", const: "Origin" },
            description: "Included only for an allowed origin.",
          },
        },
      },
      500: internalErrorResponse,
    },
  });

  /**
   * Resolves the user runtime for a request.
   *
   * @param context - Request context.
   * @returns The configured user runtime.
   * @rejects When no user runtime is configured.
   */
  const resolveUserRuntime = async (context: Context<ApiEnv>) => {
    const runtime =
      (await dependencies.getUserRuntime?.(context.env)) ??
      dependencies.userRuntime;
    if (!runtime) throw new Error("User routes are not configured.");
    return runtime;
  };
  registerUserRoutes(api, resolveUserRuntime);
  registerUserWriteRoutes(api, resolveUserRuntime);
  registerNotificationRoutes(api, resolveUserRuntime);
  registerSettingsRoutes(api, resolveUserRuntime);
  registerFeedbackRoutes(api, resolveUserRuntime);
  registerTrendsRoutes(api, resolveUserRuntime);
  registerPublicRoutes(api, resolveUserRuntime);
  registerResourceRoutes(api, resolveUserRuntime);
  registerProductRoutes(api, resolveUserRuntime);

  app.route(apiPrefix, api);
  app.openAPIRegistry.registerPath({
    method: "get",
    path: openApiJsonPath,
    operationId: "getOpenApiDocument",
    summary: "Read the OpenAPI document",
    tags: ["Documentation"],
    responses: {
      200: {
        description: "The current OpenAPI 3.1 document.",
        content: jsonContent(
          z
            .object({
              openapi: z.literal("3.1.0"),
              info: z
                .object({ title: z.string(), version: z.string() })
                .passthrough(),
              paths: z.record(z.string(), z.unknown()),
            })
            .passthrough(),
        ),
      },
    },
  });
  app.openAPIRegistry.registerPath({
    method: "get",
    path: apiDocsPath,
    operationId: "getApiReference",
    summary: "Read the interactive API reference",
    tags: ["Documentation"],
    responses: {
      200: {
        description: "Scalar reference HTML using the live OpenAPI document.",
        content: { "text/html": { schema: z.string() } },
      },
    },
  });
  app.openAPIRegistry.registerPath({
    method: "get",
    path: apiDocsRedirectPath,
    operationId: "redirectApiReference",
    summary: "Open the current API reference",
    tags: ["Documentation"],
    responses: {
      302: { description: `Redirects to \`${apiDocsPath}\`.` },
    },
  });
  // 302 so browsers don't cache the target past a version bump.
  app.get(apiDocsRedirectPath, (context) => context.redirect(apiDocsPath, 302));
  app.get(openApiJsonPath, (context) =>
    context.json(
      app.getOpenAPI31Document(
        {
          openapi: "3.1.0",
          info: {
            title: "Pocket Trash API",
            version: "0.0.0",
            description: "API documentation for Pocket Trash services.",
          },
          servers: [
            { url: "https://api.pocket-trash.app", description: "Production" },
            { url: "http://localhost:4006", description: "Local development" },
          ],
        },
        { unionPreferredType: "oneOf" },
      ),
    ),
  );
  app.get(
    apiDocsPath,
    Scalar({
      pageTitle: "Pocket Trash API Reference",
      url: openApiJsonPath,
    }),
  );

  /** Default Hono fallback retained for unknown storage routes and HTTP methods. */
  const notFoundApp = new Hono<ApiEnv>();
  app.notFound(async (context) => {
    const path = context.req.path;
    if (
      path === `${apiPrefix}/storage` ||
      path.startsWith(`${apiPrefix}/storage/`)
    ) {
      await storageMiddleware(context, async () => {
        const response = await notFoundApp.fetch(context.req.raw, context.env);
        context.res = context.newResponse(response.body, response);
      });
      return context.res;
    }
    return notFoundApp.fetch(context.req.raw, context.env);
  });

  return app;
}

/**
 * Resolves the optional upload runtime.
 *
 * @param dependencies - Application dependencies.
 * @param bindings - Request environment bindings.
 * @returns The configured upload runtime, when available.
 */
async function resolveUploadRuntime(
  dependencies: AppDependencies,
  bindings: ApiBindings,
) {
  return (
    (await dependencies.getUploadRuntime?.(bindings)) ??
    dependencies.uploadRuntime
  );
}
/**
 * Requires an upload runtime.
 *
 * @param runtime - Optional upload runtime.
 * @returns The configured upload runtime.
 * @throws {Error} When uploads are not configured.
 */
function requireUploadRuntime(runtime: UploadRuntime | undefined) {
  if (!runtime) throw new Error("Storage uploads are not configured.");
  return runtime;
}

/**
 * Resolves the configured Clerk webhook runtime.
 *
 * @param dependencies - Application dependencies.
 * @param bindings - Request environment bindings.
 * @returns The configured Clerk webhook runtime.
 * @rejects When Clerk webhooks are not configured.
 */
async function requireClerkWebhookRuntime(
  dependencies: AppDependencies,
  bindings: ApiBindings,
): Promise<ClerkWebhookRuntime> {
  const runtime =
    (await dependencies.getClerkWebhookRuntime?.(bindings)) ??
    dependencies.clerkWebhookRuntime;
  if (!runtime) throw new Error("Clerk webhooks are not configured.");
  return runtime;
}

/**
 * Resolves the configured Linear webhook runtime.
 *
 * @param dependencies - Application dependencies.
 * @param bindings - Request environment bindings.
 * @returns The configured Linear webhook runtime.
 * @rejects When Linear webhooks are not configured.
 */
async function requireLinearWebhookRuntime(
  dependencies: AppDependencies,
  bindings: ApiBindings,
): Promise<LinearWebhookRuntime> {
  const runtime =
    (await dependencies.getLinearWebhookRuntime?.(bindings)) ??
    dependencies.linearWebhookRuntime;
  if (!runtime) throw new Error("Linear webhooks are not configured.");
  return runtime;
}

/**
 * Authenticates a storage request. Only starting an upload and deleting a file
 * count against the write limit: the web app does not retry a 429, so limiting
 * a started upload's file or completion step would waste the whole upload.
 *
 * @param context - Storage request context; its headers carry CORS.
 * @param runtime - Upload runtime.
 * @param counted - Whether the request counts against `USER_WRITE_LIMITER`.
 * @returns The actor, or a 401 or 429 response.
 * @rejects When authentication infrastructure fails.
 */
async function authenticateUpload(
  context: Context<ApiEnv>,
  runtime: UploadRuntime,
  counted: boolean,
): Promise<UploadActor | Response> {
  const actor = await runtime.authenticate(
    context.req.raw,
    counted
      ? { limiter: "USER_WRITE_LIMITER", route: routePath(context) }
      : undefined,
  );
  if (actor === "rate_limited") {
    context.header("retry-after", "60");
    return context.json({ error: "rate_limited" }, 429);
  }
  if (actor === "clerk_busy") return clerkBusy(context);
  return actor ?? context.json({ error: "unauthorized" }, 401);
}

/**
 * Converts a storage-session failure into its caller-visible JSON response.
 * Uses the context so CORS headers set by the storage middleware survive.
 *
 * @param context - Storage request context.
 * @param error - Candidate error.
 * @returns Upload error body with the operation's HTTP status.
 * @throws When the failure is not an {@link UploadSessionError}.
 */
function uploadErrorResponse(
  context: Context<ApiEnv>,
  error: unknown,
): Response {
  if (error instanceof UploadSessionError)
    return context.json(
      {
        error: error.code,
        ...(error.imageId ? { imageId: error.imageId } : {}),
        ...(error.sha256 ? { sha256: error.sha256 } : {}),
      },
      error.status as ContentfulStatusCode,
    );
  throw new Error("Storage operation failed.");
}
