import { TokenVerificationError } from "@clerk/backend/errors";
import { createNoopLogger, loggerMessages } from "@package/logger";
import { AccountErasureInProgressError } from "@package/services";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiBindings, UserLimit } from "./app.js";
import { authenticateClerkRequest, isWithinUserLimit } from "./worker.js";

/** Clerk token verification double. */
const verifyToken = vi.hoisted(() => vi.fn());
vi.mock(
  "@clerk/backend",
  /**
   * Replaces `verifyToken` and keeps the rest of the module.
   *
   * @param load - Loads the real module.
   * @returns The mocked module.
   */
  async (load) => ({
    ...(await load<object>()),
    verifyToken,
  }),
);

/** Bindings for a production request without limiters. */
const env = {
  APP_ENV: "production",
  CLERK_SECRET_KEY: "sk_test",
} as ApiBindings;
/** Upload start limit used by the tests. */
const limit: UserLimit = {
  limiter: "USER_WRITE_LIMITER",
  route: "/api/v0/storage/upload-sessions",
};

/** A token whose header is `{"alg":"RS256"}`; `verifyToken` is mocked. */
const validToken = "eyJhbGciOiJSUzI1NiJ9.e30.AA";

/**
 * Creates a signed-in request from the production web origin.
 *
 * @param token - Bearer token.
 * @returns Request with a bearer token.
 */
function signedIn(token = validToken) {
  return new Request("https://api.pocket-trash.app/api/v0/storage", {
    headers: {
      authorization: `Bearer ${token}`,
      origin: "https://pocket-trash.app",
    },
  });
}

/** Options passed to a rate limit binding. */
type RateLimitOptions = Parameters<RateLimit["limit"]>[0];

/**
 * Creates a limiter that allows a fixed number of calls per key.
 *
 * @param allowed - Calls allowed for each key.
 * @returns Rate limit double.
 */
function limiterAllowing(allowed: number) {
  const counts = new Map<string, number>();
  return {
    limit: vi.fn(
      /**
       * Counts one call for the key.
       *
       * @param options - Limit options.
       * @param options.key - Limit key.
       * @returns Whether the call is within the limit.
       */
      async ({ key }: RateLimitOptions) => {
        counts.set(key, (counts.get(key) ?? 0) + 1);
        return { success: (counts.get(key) ?? 0) <= allowed };
      },
    ),
  };
}

describe("authenticateClerkRequest", () => {
  beforeEach(() => {
    verifyToken.mockReset();
    verifyToken.mockResolvedValue({ sub: "user_1" });
  });

  it("returns null for a token whose header is not an object", async () => {
    verifyToken.mockRejectedValue(
      new TypeError("Cannot read properties of null"),
    );
    for (const token of ["bnVsbA.e30.AA", "not-a-jwt"])
      await expect(
        authenticateClerkRequest(
          signedIn(token),
          env,
          async () => {},
          createNoopLogger(),
        ),
      ).resolves.toBeNull();
    expect(verifyToken).not.toHaveBeenCalled();
  });

  it("returns null for a rejected token and an erasing account", async () => {
    verifyToken.mockRejectedValueOnce(
      new TokenVerificationError({
        message: "expired",
        reason: "token-expired",
      }),
    );
    const active = vi.fn(async () => {});
    await expect(
      authenticateClerkRequest(signedIn(), env, active, createNoopLogger()),
    ).resolves.toBeNull();
    expect(active).not.toHaveBeenCalled();

    await expect(
      authenticateClerkRequest(
        signedIn(),
        env,
        async () => {
          throw new AccountErasureInProgressError();
        },
        createNoopLogger(),
      ),
    ).resolves.toBeNull();
  });

  it("rejects when the database or Clerk keys fail, so the request gets a 500", async () => {
    const outage = new Error("connection refused");
    await expect(
      authenticateClerkRequest(
        signedIn(),
        env,
        async () => {
          throw outage;
        },
        createNoopLogger(),
      ),
    ).rejects.toBe(outage);

    verifyToken.mockRejectedValueOnce(
      new TokenVerificationError({
        message: "jwks",
        reason: "jwk-remote-failed-to-load",
      }),
    );
    await expect(
      authenticateClerkRequest(
        signedIn(),
        env,
        async () => {},
        createNoopLogger(),
      ),
    ).rejects.toBeInstanceOf(TokenVerificationError);
  });

  it("limits each user separately and skips the account check when limited", async () => {
    const limiter = limiterAllowing(1);
    const active = vi.fn(async () => {});
    const limitedEnv = { ...env, USER_WRITE_LIMITER: limiter };
    /**
     * Authenticates one upload start.
     *
     * @returns Authentication result.
     */
    const call = () =>
      authenticateClerkRequest(
        signedIn(),
        limitedEnv,
        active,
        createNoopLogger(),
        limit,
      );

    await expect(call()).resolves.toMatchObject({ clerkId: "user_1" });
    await expect(call()).resolves.toBe("rate_limited");
    expect(active).toHaveBeenCalledTimes(1);
    verifyToken.mockResolvedValue({ sub: "user_2" });
    await expect(call()).resolves.toMatchObject({ clerkId: "user_2" });
    expect(limiter.limit).toHaveBeenLastCalledWith({ key: "user_2" });
  });
});

describe("isWithinUserLimit", () => {
  it("logs a hashed user ID when a user reaches the limit", async () => {
    const logger = createNoopLogger();
    const warn = vi.spyOn(logger, "warn");
    await expect(
      isWithinUserLimit(limiterAllowing(0), "user_1", limit, logger),
    ).resolves.toBe(false);
    expect(warn).toHaveBeenCalledWith(loggerMessages.api.rateLimitReached, {
      attributes: {
        clerkIdHash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/u),
        limiter: "USER_WRITE_LIMITER",
        route: limit.route,
      },
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("user_1");
  });

  it("allows the request and logs an error when the limiter is missing or fails", async () => {
    const logger = createNoopLogger();
    const error = vi.spyOn(logger, "error");
    await expect(
      isWithinUserLimit(undefined, "user_1", limit, logger),
    ).resolves.toBe(true);
    await expect(
      isWithinUserLimit(
        {
          /**
           * Fails like an unavailable limiter.
           *
           * @returns Never.
           * @rejects Always.
           */
          limit: async () => {
            throw new Error("limiter down");
          },
        },
        "user_1",
        limit,
        logger,
      ),
    ).resolves.toBe(true);
    expect(error).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenLastCalledWith(
      loggerMessages.api.rateLimitFailed,
      expect.objectContaining({ error: expect.any(Error) }),
    );
  });
});
