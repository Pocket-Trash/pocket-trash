import {
  ClerkAPIResponseError,
  TokenVerificationError,
} from "@clerk/backend/errors";
import { createNoopLogger, loggerMessages } from "@package/logger";
import { AccountErasureInProgressError } from "@package/services";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import type { ApiBindings, UserLimit } from "./app.js";
import {
  apiKeyAccess,
  authenticateClerkRequest,
  ipLimitKey,
  isWithinUserLimit,
} from "./worker.js";

/** Clerk token verification double. */
const verifyToken = vi.hoisted(() => vi.fn());
/** Clerk API key verification double. */
const verifyApiKey = vi.hoisted(() => vi.fn());
vi.mock(
  "@clerk/backend",
  /**
   * Replaces `verifyToken` and API key verification and keeps the rest of the module.
   *
   * @param load - Loads the real module.
   * @returns The mocked module.
   */
  async (load) => ({
    ...(await load<object>()),
    /**
     * Creates a Clerk client whose API key verification is mocked.
     *
     * @returns Clerk client double.
     */
    createClerkClient: () => ({ apiKeys: { verify: verifyApiKey } }),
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

/** A well-formed Clerk API key secret; verification is mocked. */
const apiKeySecret = "ak_0123456789abcdefABCDEF";

/**
 * Creates an API key request with no `Origin`, as an agent or script sends it.
 *
 * @param token - Bearer token.
 * @returns Request with a bearer API key.
 */
function withKey(token = apiKeySecret) {
  return new Request("https://api.pocket-trash.app/api/v0/collections", {
    headers: {
      authorization: `Bearer ${token}`,
      "cf-connecting-ip": "203.0.113.7",
    },
  });
}

/**
 * Creates the Clerk SDK error thrown for a failed Backend API call.
 *
 * @param status - HTTP status, or `undefined` for a network failure.
 * @param retryAfter - Seconds Clerk asks callers to wait.
 * @returns Clerk API response error.
 */
function clerkError(status: number | undefined, retryAfter?: number) {
  return new ClerkAPIResponseError("Clerk failed", {
    data: [],
    retryAfter,
    status,
  } as never);
}

describe("authenticateClerkRequest with an API key", () => {
  /** Bindings with an IP limiter that always allows. */
  const keyEnv = { ...env, API_KEY_IP_LIMITER: limiterAllowing(100) };
  /** Account checks shared by the API key tests. */
  let isBanned: Mock<(clerkId: string) => Promise<boolean>>;

  beforeEach(() => {
    verifyToken.mockReset();
    verifyApiKey.mockReset();
    verifyApiKey.mockResolvedValue({
      claims: { role: "admin" },
      expired: false,
      id: "ak_id_1",
      revoked: false,
      subject: "user_1",
    });
    isBanned = vi.fn<(clerkId: string) => Promise<boolean>>();
    isBanned.mockResolvedValue(false);
  });

  /**
   * Authenticates one API key request against the shared doubles.
   *
   * @param request - Request to authenticate.
   * @param bindings - Worker bindings.
   * @param active - Account activity check.
   * @returns Authentication result.
   */
  const call = (
    request = withKey(),
    bindings: ApiBindings = keyEnv,
    active = vi.fn().mockResolvedValue(undefined),
  ) =>
    authenticateClerkRequest(
      request,
      bindings,
      active,
      createNoopLogger(),
      undefined,
      { isBanned },
    );

  it("acts as role user with no Origin, whatever the key's claims say", async () => {
    await expect(call()).resolves.toEqual({ clerkId: "user_1", role: "user" });
    expect(verifyApiKey).toHaveBeenCalledWith(apiKeySecret);
    expect(verifyToken).not.toHaveBeenCalled();
  });

  it("rejects revoked, expired, and organization keys", async () => {
    for (const key of [
      { revoked: true },
      { expired: true },
      { subject: "org_1" },
    ]) {
      verifyApiKey.mockResolvedValueOnce({
        expired: false,
        id: "ak_id_1",
        revoked: false,
        subject: "user_1",
        ...key,
      });
      await expect(call()).resolves.toBeNull();
    }
  });

  it("rejects a malformed key without calling Clerk", async () => {
    for (const token of ["ak_", "ak_has space", `ak_${"a".repeat(600)}`])
      await expect(call(withKey(token))).resolves.toBeNull();
    expect(verifyApiKey).not.toHaveBeenCalled();
  });

  it("logs Clerk throttling and unexpected rejections, but not a bad key", async () => {
    const logger = createNoopLogger();
    const warn = vi.spyOn(logger, "warn");
    /**
     * Authenticates one key request with the spied logger.
     *
     * @returns Authentication result.
     */
    const logged = () =>
      authenticateClerkRequest(
        withKey(),
        keyEnv,
        async () => {},
        logger,
        undefined,
        { isBanned },
      );
    verifyApiKey.mockRejectedValueOnce(clerkError(404));
    await logged();
    expect(warn).not.toHaveBeenCalled();
    verifyApiKey.mockRejectedValueOnce(clerkError(429, 7));
    await expect(logged()).resolves.toBe("clerk_busy");
    expect(warn).toHaveBeenLastCalledWith(
      loggerMessages.api.apiKeyVerificationFailed,
      {
        attributes: expect.objectContaining({
          authMethod: "api_key",
          status: 429,
        }),
      },
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain(apiKeySecret);
  });

  it("applies the per-IP limit before calling Clerk", async () => {
    const limiter = limiterAllowing(0);
    await expect(
      call(withKey(), { ...env, API_KEY_IP_LIMITER: limiter }),
    ).resolves.toBe("rate_limited");
    expect(limiter.limit).toHaveBeenCalledWith({ key: "203.0.113.7" });
    expect(verifyApiKey).not.toHaveBeenCalled();
  });

  it("returns clerk_busy without calling Clerk when the instance-wide cap is reached", async () => {
    const verifyLimiter = limiterAllowing(0);
    await expect(
      call(withKey(), { ...keyEnv, API_KEY_VERIFY_LIMITER: verifyLimiter }),
    ).resolves.toBe("clerk_busy");
    expect(verifyLimiter.limit).toHaveBeenCalledWith({ key: "all" });
    expect(verifyApiKey).not.toHaveBeenCalled();
  });

  it("maps Clerk failures to 401, 503, or a rejection", async () => {
    for (const status of [400, 404, 422]) {
      verifyApiKey.mockRejectedValueOnce(clerkError(status));
      await expect(call()).resolves.toBeNull();
    }
    verifyApiKey.mockRejectedValueOnce(clerkError(429, 7));
    await expect(call()).resolves.toBe("clerk_busy");
    for (const failure of [
      clerkError(401),
      clerkError(503),
      clerkError(undefined),
      new Error("boom"),
    ]) {
      verifyApiKey.mockRejectedValueOnce(failure);
      await expect(call()).rejects.toBe(failure);
    }
  });

  it("checks the per-user limit, erasure, and local ban after verification", async () => {
    const limited = {
      ...keyEnv,
      USER_READ_LIMITER: limiterAllowing(0),
    };
    await expect(
      authenticateClerkRequest(
        withKey(),
        limited,
        async () => {},
        createNoopLogger(),
        { limiter: "USER_READ_LIMITER", route: "/api/v0/collections" },
        { isBanned },
      ),
    ).resolves.toBe("rate_limited");

    await expect(
      call(
        withKey(),
        keyEnv,
        vi.fn().mockRejectedValue(new AccountErasureInProgressError()),
      ),
    ).resolves.toBeNull();

    isBanned.mockResolvedValueOnce(true);
    await expect(call()).resolves.toBeNull();
    expect(isBanned).toHaveBeenLastCalledWith("user_1");
  });

  it("verifies every request, so a revoked key fails at once", async () => {
    await expect(call()).resolves.toMatchObject({ clerkId: "user_1" });
    verifyApiKey.mockRejectedValueOnce(clerkError(404));
    await expect(call()).resolves.toBeNull();
    expect(verifyApiKey).toHaveBeenCalledTimes(2);
  });

  it("rejects keys where the caller does not accept them", async () => {
    await expect(
      authenticateClerkRequest(
        withKey(),
        keyEnv,
        async () => {},
        createNoopLogger(),
      ),
    ).resolves.toBeNull();
    expect(verifyApiKey).not.toHaveBeenCalled();
  });

  it("logs the auth method and key ID, never the secret", async () => {
    const logger = createNoopLogger();
    const warn = vi.spyOn(logger, "warn");
    await authenticateClerkRequest(
      withKey(),
      { ...keyEnv, USER_READ_LIMITER: limiterAllowing(0) },
      async () => {},
      logger,
      { limiter: "USER_READ_LIMITER", route: "/api/v0/collections" },
      { isBanned },
    );
    expect(warn).toHaveBeenCalledWith(
      loggerMessages.api.rateLimitReached,
      expect.objectContaining({
        attributes: expect.objectContaining({
          apiKeyId: "ak_id_1",
          authMethod: "api_key",
        }),
      }),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain(apiKeySecret);
  });
});

describe("ipLimitKey", () => {
  it("keeps IPv4 and groups IPv6 by its /64 prefix", () => {
    expect(ipLimitKey("203.0.113.7")).toBe("203.0.113.7");
    expect(ipLimitKey("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
    expect(ipLimitKey("2001:0DB8:0001:0002:aaaa:bbbb:cccc:dddd")).toBe(
      "2001:db8:1:2::/64",
    );
    expect(ipLimitKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
  });
});

describe("apiKeyAccess", () => {
  it("rejects banned and pending-ban accounts only", async () => {
    const getBanState = vi.fn();
    const access = apiKeyAccess({ getBanState });
    for (const [state, banned] of [
      [{ status: "banned" }, true],
      [{ status: "pending_ban" }, true],
      [{ status: "pending_unban" }, false],
      [{ status: "unbanned" }, false],
      [null, false],
    ] as const) {
      getBanState.mockResolvedValueOnce(state);
      await expect(access.isBanned("user_1")).resolves.toBe(banned);
    }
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
        authMethod: "session",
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
