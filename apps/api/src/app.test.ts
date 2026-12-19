import {
  createLogger,
  createNoopLogger,
  type LogEvent,
  loggerValues,
} from "@package/logger";
import {
  hashLogIdentifier,
  type StorageService,
  UploadSessionError,
} from "@package/services";
import { describe, expect, it, vi } from "vitest";
import {
  apiDocsPath,
  clerkWebhookPath,
  createApp,
  healthPath,
  linearWebhookPath,
  logsPath,
  notificationsLivePath,
  notificationsPushPath,
  openApiJsonPath,
  realtimeHealthPath,
  type UploadRuntime,
  uploadSessionsPath,
} from "./app.js";

describe("api", () => {
  it("publishes the shared fountain-pen nib-state union in live OpenAPI", async () => {
    const response = await createApp().request(openApiJsonPath);
    const document = (await response.json()) as {
      /** Published OpenAPI components. */
      components: {
        /** Reusable schemas keyed by their public contract names. */
        schemas: Record<
          string,
          {
            /** Alternatives of a discriminated state. */
            oneOf?: Array<{
              /** Fields exposed by one state. */
              properties: {
                /** Nib-state discriminator. */
                mode: {
                  /** Allowed state label. */
                  enum: string[];
                };
              };
            }>;
          }
        >;
      };
    };
    expect(document.components.schemas).toHaveProperty("FountainPenDetails");
    expect(document.components.schemas).toHaveProperty("NibDetails");
    expect(
      document.components.schemas.FountainPenNibState?.oneOf?.map(
        (option) => option.properties.mode.enum[0],
      ),
    ).toEqual(["default", "owned", "none"]);
  });
  it("hides internal routes from the reference and redirects /api/docs", async () => {
    const app = createApp();
    const redirect = await app.request("/api/docs");
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe(apiDocsPath);

    const document = (await (await app.request(openApiJsonPath)).json()) as {
      /** OpenAPI operations keyed by route path and method. */
      paths: Record<
        string,
        Record<
          string,
          {
            /** Operation description. */
            description?: string;
            /** Whether the reference page hides the operation. */
            "x-internal"?: boolean;
          }
        >
      >;
    };
    const internal = Object.entries(document.paths)
      .filter(([, operations]) =>
        Object.values(operations).some((operation) => operation["x-internal"]),
      )
      .map(([path]) => path)
      .sort();
    expect(internal).toEqual([
      "/api/v0/logs",
      "/api/v0/notifications/push",
      "/api/v0/webhooks/clerk",
      "/api/v0/webhooks/clerk/{initials}",
      "/api/v0/webhooks/linear",
      "/api/v0/webhooks/linear/{initials}",
    ]);
    expect(document.paths[notificationsLivePath]?.get?.description).toMatch(
      /^Session token only\./,
    );
  });
  it("serves only the restored API shell", async () => {
    const app = createApp();
    const healthResponse = await app.request(healthPath);

    await expect(healthResponse.json()).resolves.toEqual({
      ok: true,
      service: "api",
    });
    await expect(app.request(apiDocsPath)).resolves.toMatchObject({
      status: 200,
    });

    const openApiResponse = await app.request(openApiJsonPath);
    const document = (await openApiResponse.json()) as {
      /** OpenAPI operations keyed by route path. */
      paths: Record<string, unknown>;
    };
    expect(document.paths).toHaveProperty(healthPath);
    expect(document.paths).toHaveProperty(logsPath);
    expect(document.paths).toHaveProperty(uploadSessionsPath);

    for (const path of [
      "/",
      "/health",
      "/api/v0/feature-flags/beta",
      "/api/v0/mobile-version",
      "/api/v0/user/settings",
    ]) {
      await expect(app.request(path)).resolves.toMatchObject({ status: 404 });
    }
  });

  it("checks the configured realtime hub through the binding", async () => {
    const app = createApp();
    const health = vi.fn(async (hub: string) => ({ hub }));

    const response = await app.request(
      realtimeHealthPath,
      {},
      {
        REALTIME: { health },
        REALTIME_HUB: "pr-42",
      },
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      hub: "pr-42",
      ok: true,
      service: "realtime",
    });
    expect(health).toHaveBeenCalledWith("pr-42");
    await expect(app.request(realtimeHealthPath)).resolves.toMatchObject({
      status: 503,
    });
  });

  it("reuses a realtime health result for a minute", async () => {
    vi.useFakeTimers();
    const app = createApp();
    const health = vi.fn(async (hub: string) => ({ hub }));
    const env = { REALTIME: { health }, REALTIME_HUB: "pr-42" };

    await app.request(realtimeHealthPath, {}, env);
    await app.request(realtimeHealthPath, {}, env);
    expect(health).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(60_001);
    await app.request(realtimeHealthPath, {}, env);
    expect(health).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("authenticates live sockets and keeps the token from the realtime Worker", async () => {
    const authenticate = vi.fn(async (_request: Request, token: string) =>
      token === "good" ? "user_a" : token === "busy" ? "rate_limited" : null,
    );
    const rejected = new Response("rejected");
    const app = createApp({
      liveRuntime: {
        authenticate,
        /**
         * Returns the fixed rejection response.
         *
         * @returns The rejection response.
         */
        reject: () => rejected,
      },
    });
    const fetch = vi.fn(async () => new Response("upgraded"));
    const env = {
      REALTIME: { fetch, health: vi.fn(), push: vi.fn() },
      REALTIME_HUB: "pr-42",
    };
    /**
     * Opens a socket with the given headers.
     *
     * @param headers - Request headers.
     * @returns The API response.
     */
    const open = (headers: Record<string, string>) =>
      app.request(notificationsLivePath, { headers }, env);
    const upgrade = { upgrade: "websocket" };

    expect((await open({})).status).toBe(426);
    expect(
      (await open({ ...upgrade, "sec-websocket-protocol": "bearer.good" }))
        .status,
    ).toBe(400);
    expect(
      await open({
        ...upgrade,
        "sec-websocket-protocol": "pocket-trash-notifications, bearer.bad",
      }),
    ).toBe(rejected);
    expect(
      (
        await open({
          ...upgrade,
          "sec-websocket-protocol": "pocket-trash-notifications, bearer.busy",
        })
      ).status,
    ).toBe(429);
    expect(fetch).not.toHaveBeenCalled();

    const response = await open({
      ...upgrade,
      "sec-websocket-protocol": "pocket-trash-notifications, bearer.good",
    });
    await expect(response.text()).resolves.toBe("upgraded");
    const forwarded = (fetch.mock.calls[0] as unknown as [Request])[0];
    expect(Object.fromEntries(forwarded.headers)).toEqual({
      upgrade: "websocket",
      "x-pocket-trash-live-hub": "pr-42",
      "x-pocket-trash-live-key": hashLogIdentifier("user_a"),
    });
    expect(forwarded.url).not.toContain("good");

    expect(
      (
        await createApp().request(
          notificationsLivePath,
          {
            headers: {
              ...upgrade,
              "sec-websocket-protocol":
                "pocket-trash-notifications, bearer.good",
            },
          },
          env,
        )
      ).status,
    ).toBe(503);
  });

  it("pushes refetch signals only with the shared secret", async () => {
    const app = createApp();
    const push = vi.fn(async () => 3);
    const env = {
      NOTIFICATION_PUSH_SECRET: "s".repeat(32),
      REALTIME: { fetch: vi.fn(), health: vi.fn(), push },
      REALTIME_HUB: "pr-42",
    };
    /**
     * Sends a push with the given secret and body.
     *
     * @param secret - Bearer secret.
     * @param body - JSON body.
     * @param bindings - Environment bindings.
     * @returns The API response.
     */
    const send = (secret: string, body: unknown, bindings: object = env) =>
      app.request(
        notificationsPushPath,
        {
          body: JSON.stringify(body),
          headers: {
            authorization: `Bearer ${secret}`,
            "content-type": "application/json",
          },
          method: "POST",
        },
        bindings,
      );
    const target = { clerkIds: ["user_a"], type: "users" };

    expect((await send("wrong", target)).status).toBe(401);
    expect((await send("s".repeat(32), { type: "admins" })).status).toBe(400);
    expect(
      (
        await send("s".repeat(32), target, {
          ...env,
          NOTIFICATION_PUSH_SECRET: undefined,
        })
      ).status,
    ).toBe(503);
    expect(push).not.toHaveBeenCalled();

    const response = await send("s".repeat(32), target);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ delivered: 3 });
    expect(push).toHaveBeenCalledWith("pr-42", {
      tags: [hashLogIdentifier("user_a")],
      type: "users",
    });
    expect(
      (
        await app.request(
          notificationsPushPath,
          {
            body: JSON.stringify(target),
            headers: { "content-type": "application/json" },
            method: "POST",
          },
          env,
        )
      ).status,
    ).toBe(401);
  });

  it("validates, authenticates, and forwards client logs", async () => {
    const events: LogEvent[] = [];
    const app = createApp({
      runtimeConfig: {
        clientLogKey: "expected",
        logger: createLogger({
          app: "api",
          environment: "test",
          transports: [
            {
              /**
               * Captures a structured event for assertions.
               *
               * @param event - Sanitized log event.
               */
              log(event) {
                events.push(event);
              },
            },
          ],
        }),
      },
    });

    await expect(
      app.request(logsPath, {
        body: JSON.stringify({
          app: "web",
          environment: "test",
          level: "info",
          message: "client.clicked",
        }),
        method: "POST",
      }),
    ).resolves.toMatchObject({ status: 401 });

    const response = await app.request(logsPath, {
      body: JSON.stringify({
        app: "web",
        attributes: { token: "secret" },
        environment: "test",
        eventId: "client-event-1",
        level: "info",
        message: "client.clicked",
      }),
      headers: { [loggerValues.logProxy.clientKeyHeader]: "expected" },
      method: "POST",
    });

    await expect(response.json()).resolves.toEqual({ accepted: 1 });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      attributes: {
        source: loggerValues.logProxy.source,
        token: "[REDACTED]",
      },
      message: "client.clicked",
    });
  });

  it("rejects malformed client logs", async () => {
    const app = createApp({
      runtimeConfig: { logger: createNoopLogger() },
    });

    await expect(
      app.request(logsPath, { body: "not-json", method: "POST" }),
    ).resolves.toMatchObject({ status: 400 });
    await expect(
      app.request(logsPath, {
        body: JSON.stringify({ level: "info" }),
        method: "POST",
      }),
    ).resolves.toMatchObject({ status: 400 });
  });

  it("accepts only the configured local webhook initials", async () => {
    const handle = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    const app = createApp({
      clerkWebhookRuntime: { expectedInitials: "RA", handle },
    });

    expect(
      (await app.request(`${clerkWebhookPath}/ra`, { method: "POST" })).status,
    ).toBe(204);
    expect(
      (await app.request(`${clerkWebhookPath}/rb`, { method: "POST" })).status,
    ).toBe(404);
    expect(handle).toHaveBeenCalledOnce();
  });

  it("forwards primary and matching local Linear webhooks", async () => {
    const handle = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 200 }));
    const app = createApp({
      linearWebhookRuntime: { expectedInitials: "RA", handle },
    });

    const response = await app.request(linearWebhookPath, { method: "POST" });
    const local = await app.request(`${linearWebhookPath}/ra`, {
      method: "POST",
    });
    const otherLocal = await app.request(`${linearWebhookPath}/rb`, {
      method: "POST",
    });

    expect(response.status).toBe(200);
    expect(local.status).toBe(200);
    expect(otherLocal.status).toBe(404);
    expect(handle).toHaveBeenNthCalledWith(1, expect.any(Request), "primary");
    expect(handle).toHaveBeenNthCalledWith(2, expect.any(Request), "local");
  });

  it("authenticates session creation and streams each declared file", async () => {
    const service = createUploadServiceMock();
    const app = createApp({
      uploadRuntime: {
        /**
         * Returns the authenticated upload owner.
         *
         * @returns Authenticated test actor.
         */
        authenticate: async () => ({ clerkId: "user_123", role: "user" }),
        /**
         * Accepts only the preview origin used by this request.
         *
         * @param origin - Candidate request origin.
         * @returns Whether the origin matches the test preview deployment.
         */
        isAllowedOrigin: (origin) => origin === "https://preview.vercel.app",
        service,
      },
    });
    const sessionResponse = await app.request(uploadSessionsPath, {
      body: JSON.stringify({
        target: { type: "resource" },
        payload: {
          categories: ["Tools"],
          description: "Description",
          name: "Tool",
          operation: "create",
          isPrivate: true,
        },
        files: [
          {
            kind: "file",
            contentType: "application/octet-stream",
            fileName: "tool.stl",
            size: 3,
            sha256: "a".repeat(64),
          },
          {
            kind: "image",
            contentType: "image/webp",
            fileName: "tool.webp",
            size: 3,
            sha256: "b".repeat(64),
          },
        ],
      }),
      headers: {
        "content-type": "application/json",
        origin: "https://preview.vercel.app",
      },
      method: "POST",
    });

    expect(sessionResponse.status).toBe(201);
    expect(sessionResponse.headers.get("access-control-allow-origin")).toBe(
      "https://preview.vercel.app",
    );
    expect(service.create).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          isPrivate: true,
          name: "Tool",
          operation: "create",
        }),
      }),
      { clerkId: "user_123", role: "user" },
    );

    const uploadRequest = new Request(
      `https://api.example.test${uploadSessionsPath}/00000000-0000-4000-8000-000000000001/files/00000000-0000-4000-8000-000000000002`,
      {
        body: new Uint8Array([1, 2, 3]),
        headers: {
          "content-length": "3",
          "content-type": "application/octet-stream",
        },
        method: "PUT",
      },
    );
    const uploadResponse = await app.request(uploadRequest);

    expect(uploadResponse.status).toBe(204);
    expect(service.upload).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
      { clerkId: "user_123", role: "user" },
      uploadRequest,
    );
  });

  it("preserves CORS and logging for unknown storage paths and methods", async () => {
    const logger = createNoopLogger();
    const flush = vi.spyOn(logger, "flush");
    const app = createApp({
      uploadRuntime: {
        /**
         * Skips authentication because fallback responses never call it.
         *
         * @returns No actor.
         */
        authenticate: async () => null,
        /**
         * Allows the preview origin used by the fallback regression.
         *
         * @param origin - Request origin.
         * @returns Whether it is the expected preview.
         */
        isAllowedOrigin: (origin) => origin === "https://preview.vercel.app",
        logger,
        service: createUploadServiceMock(),
      },
    });
    for (const [method, path] of [
      ["GET", `${uploadSessionsPath}`],
      ["POST", "/api/v0/storage/unknown/nested"],
      ["PROPFIND", "/api/v0/storage/unknown/nested"],
    ] as const) {
      const response = await app.request(path, {
        method,
        headers: { origin: "https://preview.vercel.app" },
      });
      expect(response.status).toBe(404);
      expect(response.headers.get("access-control-allow-origin")).toBe(
        "https://preview.vercel.app",
      );
      expect(response.headers.get("vary")).toBe("Origin");
    }
    expect(flush).toHaveBeenCalledTimes(3);
    const preflight = await app.request("/api/v0/storage/unknown/nested", {
      method: "OPTIONS",
      headers: { origin: "https://preview.vercel.app" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(
      "https://preview.vercel.app",
    );
    expect(flush).toHaveBeenCalledTimes(3);
  });

  it("rejects unauthenticated resource upload sessions", async () => {
    const app = createApp({
      uploadRuntime: {
        /**
         * Returns no actor to exercise the unauthorized response.
         *
         * @returns No authenticated actor.
         */
        authenticate: async () => null,
        /**
         * Allows every origin so authentication remains the tested failure.
         *
         * @returns Always `true`.
         */
        isAllowedOrigin: () => true,
        service: createUploadServiceMock(),
      },
    });

    const response = await app.request(uploadSessionsPath, {
      body: "{}",
      method: "POST",
    });

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "unauthorized" });
  });

  it("uses the authenticated owner and returns stable completion errors", async () => {
    const service = createUploadServiceMock();
    service.completeUpload.mockRejectedValue(
      new UploadSessionError("uploads_incomplete", 409),
    );
    const app = createApp({
      uploadRuntime: {
        /**
         * Returns the authenticated upload owner.
         *
         * @returns Authenticated test actor.
         */
        authenticate: async () => ({ clerkId: "user_123", role: "user" }),
        /**
         * Allows every origin for the completion-error test.
         *
         * @returns Always `true`.
         */
        isAllowedOrigin: () => true,
        service,
      },
    });

    const response = await app.request(
      `${uploadSessionsPath}/00000000-0000-4000-8000-000000000001/complete`,
      { method: "POST" },
    );

    expect(service.completeUpload).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      { clerkId: "user_123", role: "user" },
    );
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "uploads_incomplete",
    });
  });
  it("limits upload starts and deletions per user and keeps CORS on storage errors", async () => {
    const service = createUploadServiceMock();
    service.completeUpload.mockRejectedValue(
      new UploadSessionError("uploads_incomplete", 409),
    );
    const authenticate = vi.fn<UploadRuntime["authenticate"]>(
      async () => "rate_limited",
    );
    const close = vi.fn(async () => {});
    const app = createApp({
      uploadRuntime: {
        authenticate,
        close,
        /**
         * Allows the web origin used by the CORS assertions.
         *
         * @returns Always `true`.
         */
        isAllowedOrigin: () => true,
        service,
      },
    });
    const origin = { origin: "https://pocket-trash.app" };
    const session = "00000000-0000-4000-8000-000000000001";

    const limited = await app.request(uploadSessionsPath, {
      method: "POST",
      headers: origin,
    });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect(limited.headers.get("access-control-allow-origin")).toBe(
      "https://pocket-trash.app",
    );
    await expect(limited.json()).resolves.toEqual({ error: "rate_limited" });
    expect(authenticate).toHaveBeenLastCalledWith(expect.any(Request), {
      limiter: "USER_WRITE_LIMITER",
      route: uploadSessionsPath,
    });

    await app.request("/api/v0/storage/file/resource_image/42", {
      method: "DELETE",
      headers: origin,
    });
    expect(authenticate).toHaveBeenLastCalledWith(expect.any(Request), {
      limiter: "USER_WRITE_LIMITER",
      route: "/api/v0/storage/file/:fileType/:fileId",
    });

    authenticate.mockResolvedValue({ clerkId: "user_123", role: "user" });
    const failed = await app.request(
      `${uploadSessionsPath}/${session}/complete`,
      { method: "POST", headers: origin },
    );
    expect(authenticate).toHaveBeenLastCalledWith(
      expect.any(Request),
      undefined,
    );
    expect(failed.status).toBe(409);
    expect(failed.headers.get("access-control-allow-origin")).toBe(
      "https://pocket-trash.app",
    );
    expect(close).toHaveBeenCalledTimes(3);
    expect(limited.headers.get("access-control-expose-headers")).toBe(
      "retry-after",
    );

    authenticate.mockRejectedValue(new Error("database unavailable"));
    const outage = await app.request(uploadSessionsPath, {
      method: "POST",
      headers: origin,
    });
    expect(outage.status).toBe(500);
    expect(close).toHaveBeenCalledTimes(4);

    const document = await (await app.request(openApiJsonPath)).json();
    expect(document).toHaveProperty(
      ["paths", uploadSessionsPath, "post", "responses", "429"],
      expect.anything(),
    );
    expect(document).toHaveProperty(
      [
        "paths",
        "/api/v0/storage/file/{fileType}/{fileId}",
        "delete",
        "responses",
        "429",
      ],
      expect.anything(),
    );
  });

  it("validates generic deletion targets before calling services", async () => {
    const service = createUploadServiceMock();
    const app = createApp({
      uploadRuntime: {
        /**
         * Returns the authenticated upload owner.
         *
         * @returns Authenticated test actor.
         */
        authenticate: async () => ({ clerkId: "user_123", role: "user" }),
        /**
         * Allows every origin for deletion-target validation.
         *
         * @returns Always `true`.
         */
        isAllowedOrigin: () => true,
        service,
      },
    });
    for (const path of [
      "unknown/1",
      "resource_image/0",
      "product_image/not-a-number",
    ]) {
      expect(
        (
          await app.request(`/api/v0/storage/file/${path}`, {
            method: "DELETE",
          })
        ).status,
      ).toBe(400);
    }
    expect(service.deleteFile).not.toHaveBeenCalled();
    expect(
      (
        await app.request("/api/v0/storage/file/resource_image/42", {
          method: "DELETE",
        })
      ).status,
    ).toBe(204);
    expect(service.deleteFile).toHaveBeenCalledWith({
      fileType: "resource_image",
      fileId: 42,
      actor: { clerkId: "user_123", role: "user" },
    });
  });
});

/**
 * Creates a minimal storage service double for API route tests.
 *
 * @returns Storage service with inspectable Vitest methods.
 */
function createUploadServiceMock() {
  return {
    eraseAccountObjects: vi.fn(async () => ({ exceptions: [] })),
    snapshotErasureTargets: vi.fn(async () => {}),
    cleanupExpired: vi.fn(async () => 0),
    completeUpload: vi.fn(async () => ({ resourceId: 1000, version: 1 })),
    deleteFile: vi.fn(async () => {}),
    create: vi.fn(async () => ({
      expiresAt: "2026-09-17T01:00:00.000Z",
      id: "00000000-0000-4000-8000-000000000001",
      uploads: [
        {
          contentType: "application/octet-stream",
          fileName: "tool.stl",
          id: "00000000-0000-4000-8000-000000000002",
          kind: "file" as const,
          size: 3,
        },
      ],
    })),
    upload: vi.fn(async () => {}),
  } satisfies StorageService;
}

describe("upload runtime lifecycle", () => {
  it.each([false, true])(
    "resolves one runtime per request and flushes its logger (failure=%s)",
    async (fails) => {
      const service = createUploadServiceMock();
      if (fails)
        service.deleteFile.mockRejectedValueOnce(
          new Error("private SQL payload"),
        );
      const flush = vi.fn(async () => {});
      const logger = { ...createNoopLogger(), flush };
      const getUploadRuntime = vi.fn(() => ({
        logger,
        service,
        /**
         * Returns the authenticated owner used by the lifecycle request.
         *
         * @returns Authenticated test actor.
         */
        authenticate: async () => ({ clerkId: "owner", role: "user" as const }),
        /**
         * Allows every origin for the runtime lifecycle test.
         *
         * @returns Always `true`.
         */
        isAllowedOrigin: () => true,
      }));
      const app = createApp({ getUploadRuntime });
      const response = await app.request(
        "/api/v0/storage/file/product_image/42",
        { method: "DELETE" },
      );
      expect(response.status).toBe(fails ? 500 : 204);
      expect(getUploadRuntime).toHaveBeenCalledOnce();
      expect(flush).toHaveBeenCalledOnce();
    },
  );
});
