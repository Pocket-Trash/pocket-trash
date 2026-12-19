import { createClerkClient, verifyToken } from "@clerk/backend";
import {
  ClerkAPIResponseError,
  TokenVerificationError,
  TokenVerificationErrorReason,
} from "@clerk/backend/errors";
import { decodeJwt } from "@clerk/backend/jwt";
import { isLogLevel, type Logger, loggerMessages } from "@package/logger";
import {
  AccountErasureInProgressError,
  hashLogIdentifier,
  signResourceUrl,
  type UsersService,
} from "@package/services";
import { type Actor, normalizeActor } from "@package/services/authorization";
import {
  type ApiBindings,
  createApp,
  liveProtocol,
  notificationsLivePath,
  type UserLimit,
} from "./app.js";
import { drainAuditQueue } from "./audit.js";
import { findClerkOrphans } from "./clerk-orphans.js";
import { createClerkWebhookHandler } from "./clerk-webhooks.js";
import { createErasureOperations, drainErasureQueue } from "./erasure.js";
import { createApiLogger, createApiServices } from "./lib/services.js";
import { createLinearWebhookHandler } from "./linear-webhooks.js";

/**
 * API application configured for the Cloudflare worker runtime.
 *
 * @internal Exported for independent route inventory and OpenAPI coverage checks.
 */
export const app = createApp({
  /**
   * Creates the Clerk webhook runtime for a request.
   *
   * @param bindings - Worker environment bindings.
   * @returns The configured Clerk webhook runtime.
   */
  getClerkWebhookRuntime(bindings) {
    validateClerkWebhookBindings(bindings);
    const { logger, services } = createApiServices(bindings);
    const handle = createClerkWebhookHandler({
      erasure: services.db.erasure,
      erasureHmacSecret: bindings.ERASURE_HMAC_SECRET,
      logger,
      signingSecret: bindings.CLERK_WEBHOOK_SIGNING_SECRET as string,
      targets: bindings.CLERK_WEBHOOK_TARGETS,
      users: services.db.users,
    });

    return {
      expectedInitials: bindings.URL_INITIALS?.trim().toUpperCase(),
      /**
       * Routes a delivery with the current environment kind.
       *
       * @param request - Incoming webhook request.
       * @param target - Routed target kind.
       * @returns The webhook response.
       */
      handle: async (request, target) => {
        try {
          return await handle(
            request,
            target === "local"
              ? "local"
              : bindings.APP_ENV === "production"
                ? "production"
                : bindings.APP_ENV === "preview"
                  ? "preview"
                  : "development",
          );
        } finally {
          await services.close();
        }
      },
    };
  },
  /**
   * Creates live-notification socket authentication.
   *
   * @param bindings - Worker environment bindings.
   * @returns The live runtime.
   */
  getLiveRuntime(bindings) {
    return {
      /**
       * Verifies the socket's Clerk token, origin, and account.
       *
       * @param request - Upgrade request.
       * @param token - Clerk session token from the protocol header.
       * @returns The Clerk ID, `null` when the socket may not connect, or `"rate_limited"`.
       */
      authenticate: async (request, token) => {
        const { logger, services } = createApiServices(bindings);
        try {
          // Reuse the HTTP check, with the socket's token as a bearer header.
          const actor = await authenticateClerkRequest(
            new Request(request.url, {
              headers: {
                authorization: `Bearer ${token}`,
                origin: request.headers.get("origin") ?? "",
              },
            }),
            bindings,
            services.db.erasure.assertAccountActive,
            logger,
            { limiter: "LIVE_CONNECT_LIMITER", route: notificationsLivePath },
          );
          // Keys are not accepted here, so Clerk's key rate limit cannot occur.
          if (actor === "rate_limited") return actor;
          return actor && actor !== "clerk_busy" ? actor.clerkId : null;
        } finally {
          // Rate-limit events go out by fetch; flush before the response ends the invocation.
          try {
            await logger.flush();
          } finally {
            await services.close();
          }
        }
      },
      /**
       * Opens the socket only to close it with 4401, so the browser stops reconnecting.
       *
       * @returns The closing socket response.
       */
      reject: () => {
        const pair = new WebSocketPair();
        pair[1].accept();
        pair[1].close(4401, "Sign-in required.");
        return new Response(null, {
          headers: { "sec-websocket-protocol": liveProtocol },
          status: 101,
          webSocket: pair[0],
        });
      },
    };
  },
  /**
   * Creates request logging configuration.
   *
   * @param bindings - Worker environment bindings.
   * @returns The request logging configuration.
   */
  getRuntimeConfig(bindings) {
    validateApiBindings(bindings);

    return {
      clientLogKey: bindings.LOG_PROXY_CLIENT_KEY,
      logger: createApiLogger(bindings),
    };
  },
  /**
   * Creates the Linear webhook runtime for a request.
   *
   * @param bindings - Worker environment bindings.
   * @returns The configured Linear webhook runtime.
   */
  getLinearWebhookRuntime(bindings) {
    validateLinearWebhookBindings(bindings);
    const { logger, services } = createApiServices(bindings);
    const handle = createLinearWebhookHandler({
      feedback: services.db.feedback,
      logger,
      /**
       * Pushes straight to the realtime hub, since the webhook runs in the API itself.
       *
       * @param clerkId - User the update notified.
       * @returns When the hub accepts the push; skipped without a realtime binding.
       */
      push: async (clerkId) => {
        const push = bindings.REALTIME?.push(bindings.REALTIME_HUB ?? "main", {
          tags: [hashLogIdentifier(clerkId)],
          type: "users",
        });
        // Same 2-second cap as the web push, so a slow hub cannot stall Linear's delivery.
        await Promise.race([
          push,
          scheduler.wait(2_000).then(() => {
            throw new Error("Realtime push timed out.");
          }),
        ]);
      },
      signingSecret: bindings.LINEAR_WEBHOOK_SIGNING_SECRET as string,
      targets: bindings.CLERK_WEBHOOK_TARGETS,
    });
    return {
      expectedInitials: bindings.URL_INITIALS?.trim().toUpperCase(),
      /**
       * Routes a delivery with the current environment kind.
       *
       * @param request - Incoming webhook request.
       * @param target - Routed target kind.
       * @returns The webhook response.
       */
      handle: async (request, target) => {
        try {
          return await handle(
            request,
            target === "local"
              ? "local"
              : bindings.APP_ENV === "production"
                ? "production"
                : bindings.APP_ENV === "preview"
                  ? "preview"
                  : "development",
          );
        } finally {
          await services.close();
        }
      },
    };
  },
  /**
   * Creates storage and authentication dependencies for upload routes.
   *
   * @param bindings - Worker environment bindings.
   * @returns Configured upload runtime.
   * @throws {ApiEnvValidationError} When a required upload binding is missing.
   */
  getUploadRuntime(bindings) {
    const { logger, services } = storageRuntime(bindings);
    return {
      logger,
      /**
       * Authenticates an upload request, applies its per-user limit, and verifies that its account is active.
       *
       * @param request - Incoming upload request.
       * @param limit - Optional per-user limit.
       * @returns Authenticated actor, `null` for rejected credentials, origins, or accounts, `"rate_limited"`, or `"clerk_busy"` when Clerk or the instance-wide cap throttles API key verification.
       * @rejects When the database, Clerk key loading, or API key verification fails (Clerk 401, 5xx, or a network error).
       */
      authenticate: (request: Request, limit?: UserLimit) =>
        authenticateClerkRequest(
          request,
          bindings,
          services.db.erasure.assertAccountActive,
          logger,
          limit,
          apiKeyAccess(services.db.users),
        ),
      /**
       * Ends this request's database pool.
       *
       * @returns Completion after the pool closes.
       */
      close: () => services.close(),
      /**
       * Applies the current deployment's upload origin policy.
       *
       * @param origin - Candidate request origin.
       * @returns Whether the origin may use upload routes.
       */
      isAllowedOrigin: (origin: string) =>
        isAllowedWebOrigin(origin, bindings.APP_ENV),
      service: services.storage,
    };
  },
  /**
   * Creates authentication and read services for the user routes.
   *
   * @param bindings - Worker environment bindings.
   * @returns Configured user-route runtime.
   */
  getUserRuntime(bindings) {
    const { logger, services } = createUserServices(bindings);
    const cdnBaseUrl = bindings.BUNNY_CDN_BASE_URL;
    const tokenKey = bindings.BUNNY_CDN_TOKEN_KEY;
    return {
      logger,
      /**
       * Authenticates a request, applies its per-user limit, and verifies that its account is active.
       *
       * @param request - Incoming request.
       * @param limit - Per-user limit.
       * @returns Authenticated actor, `null` for rejected credentials, origins, or accounts, `"rate_limited"`, or `"clerk_busy"` when Clerk or the instance-wide cap throttles API key verification.
       * @rejects When the database, Clerk key loading, or API key verification fails (Clerk 401, 5xx, or a network error).
       */
      authenticate: (request: Request, limit?: UserLimit) =>
        authenticateClerkRequest(
          request,
          bindings,
          services.db.erasure.assertAccountActive,
          logger,
          limit,
          apiKeyAccess(services.db.users),
        ),
      /**
       * Ends this request's database pool.
       *
       * @returns Completion after the pool closes.
       */
      close: () => services.close(),
      services: {
        catalog: services.db.catalog,
        collections: services.db.collections,
        notifications: services.db.notifications,
        userSettings: services.db.userSettings,
        feedback: services.db.feedback,
        trends: services.db.trends,
        search: services.db.search,
        users: services.db.users,
        /**
         * Returns the resource service, which throws when upload storage is not configured.
         *
         * @returns Resource service.
         */
        get resources() {
          return services.resources;
        },
        ...(cdnBaseUrl && tokenKey
          ? {
              /**
               * Signs an image object path for CDN delivery.
               *
               * @param objectPath - Stored image object path.
               * @returns Signed URL.
               */
              signImageUrl: (objectPath: string) =>
                signResourceUrl({ cdnBaseUrl, objectPath, tokenKey }),
            }
          : {}),
      },
    };
  },
});
/** Cloudflare execution context accepted by the configured Hono application. */
type HonoExecutionContext = Parameters<typeof app.fetch>[2];

/**
 * Verifies that a Clerk account may act.
 *
 * @param clerkId - Clerk account identifier.
 * @returns Promise that resolves when the account is active.
 * @rejects When account access is blocked or verification fails.
 */
type AssertAccountActive = (clerkId: string) => Promise<void>;

/** Reports missing or invalid API worker bindings. */
export class ApiEnvValidationError extends Error {
  /**
   * Creates an environment validation error listing invalid bindings.
   *
   * @param variables - Missing or invalid binding names.
   */
  constructor(readonly variables: readonly string[]) {
    super(`Invalid environment variables: ${variables.join(", ")}`);
    this.name = "ApiEnvValidationError";
  }
}

/**
 * Validates optional logger and Axiom binding combinations.
 *
 * @param env - Worker environment bindings.
 * @throws {ApiEnvValidationError} When a logger value is invalid or an Axiom credential is unpaired.
 */
export function validateApiBindings(env: ApiBindings) {
  const invalidVariables: string[] = [];

  if (env.LOG_LEVEL !== undefined && !isLogLevel(env.LOG_LEVEL)) {
    invalidVariables.push("LOG_LEVEL");
  }
  if (
    env.LOGGER !== undefined &&
    !["compact", "verbose"].includes(env.LOGGER)
  ) {
    invalidVariables.push("LOGGER");
  }
  if (Boolean(env.AXIOM_TOKEN) !== Boolean(env.AXIOM_DATASET)) {
    invalidVariables.push(env.AXIOM_TOKEN ? "AXIOM_DATASET" : "AXIOM_TOKEN");
  }

  if (invalidVariables.length > 0) {
    throw new ApiEnvValidationError(invalidVariables);
  }
}

/**
 * Creates user-route services, with upload storage when its bindings are usable.
 * A bad storage binding then breaks only the resource routes, not every user route.
 *
 * @param bindings - Worker environment bindings.
 * @returns API logger and service registry.
 */
function createUserServices(bindings: ApiBindings) {
  let storageError: unknown;
  if (hasUploadBindings(bindings)) {
    try {
      return createApiServices(bindings, { storage: true });
    } catch (error) {
      // Fall through: `services.resources` then throws on the resource routes only.
      storageError = error;
    }
  }
  const runtime = createApiServices(bindings);
  if (storageError)
    runtime.logger.error(loggerMessages.api.uploadStorageUnavailable, {
      error: storageError,
    });
  return runtime;
}

/**
 * Reports whether every binding upload storage needs is set.
 *
 * @param env - Worker environment bindings.
 * @returns Whether upload storage can be configured.
 */
function hasUploadBindings(env: ApiBindings) {
  try {
    validateUploadBindings(env);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates bindings required by upload routes.
 *
 * @param env - Worker environment bindings.
 * @throws {ApiEnvValidationError} When a required upload binding is missing.
 */
export function validateUploadBindings(env: ApiBindings) {
  const required = [
    "CLERK_SECRET_KEY",
    "DATABASE_URL",
    "BUNNY_CDN_BASE_URL",
    "BUNNY_RESOURCE_FOLDER_PREFIX",
    "BUNNY_IMAGE_FOLDER_PREFIX",
    "BUNNY_STORAGE_ACCESS_KEY",
    "BUNNY_STORAGE_ENDPOINT",
    "BUNNY_STORAGE_ZONE_NAME",
  ] as const;
  const invalidVariables = required.filter((name) => !env[name]?.trim());

  if (invalidVariables.length > 0) {
    throw new ApiEnvValidationError(invalidVariables);
  }
}

/**
 * Validates bindings required by Clerk webhooks.
 *
 * @param env - Worker environment bindings.
 * @throws {ApiEnvValidationError} When a required binding is missing.
 */
export function validateClerkWebhookBindings(env: ApiBindings) {
  const required = [
    "CLERK_WEBHOOK_SIGNING_SECRET",
    "DATABASE_URL",
    "ERASURE_HMAC_SECRET",
  ] as const;
  const invalidVariables = required.filter((name) => !env[name]?.trim());
  if (invalidVariables.length > 0) {
    throw new ApiEnvValidationError(invalidVariables);
  }
}

/**
 * Validates bindings required by Linear webhooks.
 *
 * @param env - Worker environment bindings.
 * @throws {ApiEnvValidationError} When a required binding is missing.
 */
export function validateLinearWebhookBindings(env: ApiBindings) {
  const required = ["DATABASE_URL", "LINEAR_WEBHOOK_SIGNING_SECRET"] as const;
  const invalidVariables = required.filter((name) => !env[name]?.trim());
  if (invalidVariables.length > 0) {
    throw new ApiEnvValidationError(invalidVariables);
  }
}

app.onError(async (error, context) => {
  await logWorkerException(error, context.env, context.req.raw);
  return context.json({ error: "Internal server error." }, 500);
});

/**
 * Dispatches an API request and converts unhandled failures into a generic response.
 *
 * @param request - Incoming worker request.
 * @param env - Worker environment bindings.
 * @param context - Cloudflare execution context.
 * @returns API response.
 * @rejects When exception logging fails.
 */
export async function handleWorkerFetch(
  request: Request,
  env: ApiBindings,
  context: HonoExecutionContext,
): Promise<Response> {
  try {
    return await app.fetch(request, env, context);
  } catch (error) {
    await logWorkerException(error, env, request);
    return Response.json({ error: "Internal server error." }, { status: 500 });
  }
}

/**
 * Runs bounded production maintenance from the Cloudflare schedule.
 *
 * @param _controller - Schedule metadata for the current invocation.
 * @param env - Worker bindings used by maintenance services.
 * @param context - Execution context retaining background work.
 * @returns Completion after maintenance is scheduled.
 */
export async function handleWorkerScheduled(
  _controller: ScheduledController,
  env: ApiBindings,
  context: ExecutionContext,
): Promise<void> {
  if (env.APP_ENV !== "production") return;

  context.waitUntil(
    (async () => {
      let runtime: ReturnType<typeof storageRuntime> | undefined;
      try {
        runtime = storageRuntime(env);
        const clerk = createClerkClient({
          secretKey: env.CLERK_SECRET_KEY as string,
        });
        await drainAuditQueue(runtime.services.db.audit);
        const erasuresProcessed = await drainErasureQueue(
          runtime.services.db.erasure,
          createErasureOperations({
            apiKeys: clerk.apiKeys,
            clerk: clerk.users,
            erasure: runtime.services.db.erasure,
            storage: runtime.services.storage,
          }),
        );
        if (
          erasuresProcessed > 0 ||
          new Date(_controller.scheduledTime).getUTCHours() === 0
        ) {
          await runtime.services.db.trends.refreshPublicCollectionItemTrends();
        }
        if (new Date(_controller.scheduledTime).getUTCHours() === 0) {
          const candidates = await findClerkOrphans(
            clerk.users,
            runtime.services.db.users,
          );
          if (candidates.length > 0) {
            runtime.logger.error(
              loggerMessages.database.erasure.orphanCandidates,
              {
                attributes: {
                  adminLink: "https://pocket-trash.app/admin/account-erasure",
                  candidateCount: candidates.length,
                  state: "needs_attention",
                },
              },
            );
          }
        }
        await Promise.all([
          runtime.services.storage.cleanupExpired(),
          runtime.services.db.erasure.purgeExpiredReceipts(),
        ]);
      } catch {
        await logWorkerException(
          new Error("Scheduled maintenance failed."),
          env,
          new Request("https://api.pocket-trash.app/__scheduled"),
          "scheduled",
        );
      } finally {
        await runtime?.logger.flush();
        await runtime?.services.close();
      }
    })(),
  );
}

/**
 * Checks whether a request origin is trusted in the current deployment.
 *
 * @param origin - Candidate origin URL.
 * @param environment - Deployment environment name.
 * @returns Whether the origin matches the development, preview, or production policy.
 */
export function isAllowedWebOrigin(
  origin: string,
  environment = "unknown",
): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }

  if (
    environment === "development" &&
    url.protocol === "http:" &&
    url.hostname === "localhost"
  ) {
    return true;
  }
  if (url.protocol !== "https:") return false;
  if (environment === "preview") return url.hostname.endsWith(".vercel.app");
  return ["pocket-trash.app", "www.pocket-trash.app"].includes(url.hostname);
}

/** Clerk failures caused by loading keys or configuration, not by the token. */
const clerkInfrastructureFailures = new Set<string>([
  TokenVerificationErrorReason.InvalidSecretKey,
  TokenVerificationErrorReason.JWKFailedToResolve,
  TokenVerificationErrorReason.LocalJWKMissing,
  TokenVerificationErrorReason.RemoteJWKFailedToLoad,
  TokenVerificationErrorReason.RemoteJWKInvalid,
]);

/**
 * Builds the ban check that lets a route accept Clerk user API keys.
 *
 * @internal Exported for the ban-status mapping test.
 * @param users - User service that reads local ban state.
 * @returns Account checks for API keys.
 */
export function apiKeyAccess(
  users: Pick<UsersService, "getBanState">,
): ApiKeyAccess {
  return {
    /**
     * Treats a banned account or a pending ban as banned.
     *
     * @param clerkId - Clerk user ID from the verified key.
     * @returns Whether the account is banned or has a pending ban.
     * @rejects When the ban state cannot be read.
     */
    isBanned: async (clerkId) => {
      const state = await users.getBanState(clerkId);
      return state?.status === "banned" || state?.status === "pending_ban";
    },
  };
}

/** Authentication outcome: an actor, a rejection (`null`), a reached limit, or Clerk's own rate limit. */
export type AuthResult = Actor | "rate_limited" | "clerk_busy" | null;

/** How a request authenticated, added to its logs. */
type AuthLog =
  | {
      /** Clerk session token. */
      authMethod: "session";
    }
  | {
      /** Clerk user API key. */
      authMethod: "api_key";
      /** Clerk API key ID; never the secret. */
      apiKeyId: string;
    };

/** Account checks for routes that accept Clerk user API keys. */
export type ApiKeyAccess = {
  /**
   * Reports whether staff banned the account or are banning it.
   *
   * @param clerkId - Clerk user ID from the verified key.
   * @returns Whether the account is banned or has a pending ban.
   * @rejects When the ban state cannot be read.
   */
  isBanned(clerkId: string): Promise<boolean>;
};

/**
 * Loose API key secret shape that keeps obvious junk away from Clerk: printable
 * ASCII with no spaces. The SDK itself checks only the `ak_` prefix.
 * shortcut: Clerk does not document the secret format; tighten this if it does.
 */
const apiKeyPattern = /^ak_[\x21-\x7E]{1,512}$/u;

/**
 * Builds the per-IP limit key. IPv6 clients usually hold a whole /64, so the
 * key is that prefix; otherwise rotating addresses would skip the limit.
 *
 * @internal Exported for tests.
 * @param ip - Client address from `cf-connecting-ip`.
 * @returns The IPv4 address, or the IPv6 /64 prefix.
 */
export function ipLimitKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head = "", tail] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups =
    tail === undefined
      ? left
      : [
          ...left,
          ...Array<string>(8 - left.length - right.length).fill("0"),
          ...right,
        ];
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/u, ""))
    .join(":")}::/64`;
}

/**
 * Authenticates a Clerk session token from an allowed web origin, or a Clerk
 * user API key from any origin when the caller accepts keys. Then applies the
 * per-user limit before the account checks, so the limit also protects the
 * database and rejected credentials are never counted.
 *
 * @param request - Incoming request.
 * @param env - Worker environment bindings.
 * @param assertAccountActive - Verifies that the authenticated account may act.
 * @param logger - Request logger for limit events.
 * @param limit - Optional per-user limit.
 * @param apiKeys - Account checks for API keys; omit to reject keys, as the live socket does.
 * @returns Normalized actor, `null` for a rejected credential or origin or an erasing or banned account, `"rate_limited"`, or `"clerk_busy"` when Clerk rate-limits key verification.
 * @rejects When Clerk or the account check fails, so an outage returns 500 rather than 401.
 */
export async function authenticateClerkRequest(
  request: Request,
  env: ApiBindings,
  assertAccountActive: AssertAccountActive,
  logger: Logger,
  limit?: UserLimit,
  apiKeys?: ApiKeyAccess,
): Promise<AuthResult> {
  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer (.+)$/u)?.[1];
  if (token?.startsWith("ak_")) {
    return await authenticateApiKey(
      request,
      token,
      env,
      assertAccountActive,
      logger,
      limit,
      apiKeys,
    );
  }
  const origin = request.headers.get("origin");
  if (
    !token ||
    !origin ||
    !env.CLERK_SECRET_KEY ||
    !isAllowedWebOrigin(origin, env.APP_ENV)
  ) {
    return null;
  }

  // Clerk reads `header.kid` without a guard, so a crafted `null` header would throw a TypeError (500).
  let header: unknown;
  try {
    header = decodeJwt(token).header;
  } catch {
    return null;
  }
  if (!header || typeof header !== "object") return null;

  let payload: Awaited<ReturnType<typeof verifyToken>>;
  try {
    payload = await verifyToken(token, {
      authorizedParties: [origin],
      secretKey: env.CLERK_SECRET_KEY,
    });
  } catch (error) {
    if (
      error instanceof TokenVerificationError &&
      !clerkInfrastructureFailures.has(error.reason)
    )
      return null;
    throw error;
  }
  return await authorizeAccount(
    payload.sub,
    payload,
    env,
    assertAccountActive,
    logger,
    limit,
    { authMethod: "session" },
  );
}

/**
 * Verifies a Clerk user API key with Clerk on every request, with no cache, so
 * a revoked key fails at once. The per-IP limit, then an instance-wide cap,
 * run first because each verification is billed and shares the instance's
 * Backend API limit.
 *
 * @param request - Incoming request.
 * @param secret - API key secret from the bearer header.
 * @param env - Worker environment bindings.
 * @param assertAccountActive - Verifies that the key's account may act.
 * @param logger - Request logger for limit events.
 * @param limit - Optional per-user limit.
 * @param access - Ban check; absent when the caller does not accept keys.
 * @returns Actor with role `user`, `null` for a rejected key or account, `"rate_limited"` for the per-IP or per-user limit, or `"clerk_busy"` for the instance-wide cap or Clerk's own limit.
 * @rejects When Clerk rejects our secret key or is unreachable, or an account check fails.
 */
async function authenticateApiKey(
  request: Request,
  secret: string,
  env: ApiBindings,
  assertAccountActive: AssertAccountActive,
  logger: Logger,
  limit: UserLimit | undefined,
  access: ApiKeyAccess | undefined,
): Promise<AuthResult> {
  if (!access || !env.CLERK_SECRET_KEY || !apiKeyPattern.test(secret))
    return null;
  const withinIpLimit = await isWithinLimit(
    env.API_KEY_IP_LIMITER,
    ipLimitKey(request.headers.get("cf-connecting-ip") ?? "unknown"),
    {
      authMethod: "api_key",
      limiter: "API_KEY_IP_LIMITER",
      route: limit?.route ?? new URL(request.url).pathname,
    },
    logger,
  );
  if (!withinIpLimit) return "rate_limited";
  // One instance-wide count keeps IP rotation from spending the shared Clerk Backend API limit.
  const withinVerifyLimit = await isWithinLimit(
    env.API_KEY_VERIFY_LIMITER,
    "all",
    {
      authMethod: "api_key",
      limiter: "API_KEY_VERIFY_LIMITER",
      route: limit?.route ?? new URL(request.url).pathname,
    },
    logger,
  );
  if (!withinVerifyLimit) return "clerk_busy";

  let key: Awaited<
    ReturnType<ReturnType<typeof createClerkClient>["apiKeys"]["verify"]>
  >;
  try {
    key = await createClerkClient({
      secretKey: env.CLERK_SECRET_KEY,
    }).apiKeys.verify(secret);
  } catch (error) {
    // Clerk 401 means our secret key is wrong; no status means a network failure.
    if (
      !(error instanceof ClerkAPIResponseError) ||
      error.status === undefined ||
      error.status === 401 ||
      error.status >= 500
    )
      throw error;
    // 400 and 404 are a bad key; anything else (429, a disabled feature) is ours to see.
    if (error.status !== 400 && error.status !== 404)
      logger.warn(loggerMessages.api.apiKeyVerificationFailed, {
        attributes: {
          authMethod: "api_key",
          clerkTraceId: error.clerkTraceId ?? "",
          status: error.status,
        },
      });
    return error.status === 429 ? "clerk_busy" : null;
  }
  if (key.revoked || key.expired || !key.subject.startsWith("user_"))
    return null;
  const clerkId = key.subject;
  // Claims stored on the key never set the role: `null` claims make the actor a regular user.
  return await authorizeAccount(
    clerkId,
    null,
    env,
    assertAccountActive,
    logger,
    limit,
    { apiKeyId: key.id, authMethod: "api_key" },
    access,
  );
}

/**
 * Applies the per-user limit, then the erasure check, then the ban check when given.
 *
 * @param clerkId - Verified Clerk user ID.
 * @param claims - Session claims, or `null` for an API key.
 * @param env - Worker environment bindings.
 * @param assertAccountActive - Verifies that the account may act.
 * @param logger - Request logger for limit events.
 * @param limit - Optional per-user limit.
 * @param auth - How the request authenticated, for logs.
 * @param access - Ban check for API keys.
 * @returns Normalized actor, `null` for an erasing or banned account, or `"rate_limited"`.
 * @rejects When an account check fails.
 */
async function authorizeAccount(
  clerkId: string,
  claims: unknown,
  env: ApiBindings,
  assertAccountActive: AssertAccountActive,
  logger: Logger,
  limit: UserLimit | undefined,
  auth: AuthLog,
  access?: ApiKeyAccess,
): Promise<AuthResult> {
  if (
    limit &&
    !(await isWithinUserLimit(env[limit.limiter], clerkId, limit, logger, auth))
  )
    return "rate_limited";
  try {
    await assertAccountActive(clerkId);
  } catch (error) {
    if (error instanceof AccountErasureInProgressError) return null;
    throw error;
  }
  if (access && (await access.isBanned(clerkId))) return null;
  return normalizeActor(clerkId, claims);
}

/**
 * Counts one request against a per-user limit.
 *
 * @param limiter - Rate limit binding, when configured.
 * @param clerkId - Clerk user ID used as the limit key; logs get only its hash.
 * @param limit - Limit name and route pattern for logs.
 * @param logger - Request logger.
 * @param auth - How the request authenticated, for logs.
 * @returns Whether the request may continue.
 */
export async function isWithinUserLimit(
  limiter: RateLimit | undefined,
  clerkId: string,
  limit: UserLimit,
  logger: Logger,
  auth: AuthLog = { authMethod: "session" },
): Promise<boolean> {
  return await isWithinLimit(
    limiter,
    clerkId,
    {
      ...auth,
      clerkIdHash: hashLogIdentifier(clerkId),
      limiter: limit.limiter,
      route: limit.route,
    },
    logger,
  );
}

/**
 * Counts one request against a limit. A missing or failing limiter allows the
 * request and logs an error: the limit guards against abuse and must not take
 * the API down.
 *
 * @param limiter - Rate limit binding, when configured.
 * @param key - Limit key; never logged.
 * @param attributes - Log attributes for limit events.
 * @param logger - Request logger.
 * @returns Whether the request may continue.
 */
async function isWithinLimit(
  limiter: RateLimit | undefined,
  key: string,
  attributes: Record<string, string>,
  logger: Logger,
): Promise<boolean> {
  try {
    if (!limiter) throw new Error("Rate limit binding is missing.");
    const { success } = await limiter.limit({ key });
    if (!success)
      logger.warn(loggerMessages.api.rateLimitReached, { attributes });
    return success;
  } catch (error) {
    logger.error(loggerMessages.api.rateLimitFailed, { attributes, error });
    return true;
  }
}

/**
 * Records an unhandled worker failure without logging request secrets.
 *
 * @param error - Failure to record.
 * @param env - Worker environment bindings.
 * @param request - Failed request.
 * @param trigger - Worker entry point that failed.
 * @rejects When the logger cannot flush the event.
 */
async function logWorkerException(
  error: unknown,
  env: ApiBindings,
  request: Request,
  trigger = "fetch",
) {
  const logger = createApiLogger(env);
  logger.error(loggerMessages.api.workerUnhandledException, {
    attributes: {
      method: request.method,
      path: new URL(request.url).pathname,
      source: "cloudflare-worker",
      trigger,
    },
    error,
  });
  await logger.flush();
}

export default {
  fetch: handleWorkerFetch,
  scheduled: handleWorkerScheduled,
} satisfies ExportedHandler<ApiBindings>;

/**
 * Creates the configured services used by storage and maintenance routes.
 *
 * @param bindings - Worker environment bindings.
 * @returns API logger and service registry with storage enabled.
 * @throws {ApiEnvValidationError} When a required upload binding is missing.
 */
function storageRuntime(bindings: ApiBindings) {
  validateUploadBindings(bindings);
  return createApiServices(bindings, { storage: true });
}
