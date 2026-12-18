import { loggerMessages } from "@package/logger";
import { describe, expect, it, vi } from "vitest";
import { pushNotificationRefetch } from "./notifications-push";

describe("notification push", () => {
  const secret = "s".repeat(32);

  it("skips the push without a secret and says so", async () => {
    const fetcher = vi.fn();
    const warn = vi.fn();
    await pushNotificationRefetch(
      { type: "everyone" },
      {
        apiUrl: "https://api.test",
        fetcher,
        logger: { warn },
        secret: undefined,
      },
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      loggerMessages.web.notificationsPushSkipped,
      { attributes: { audience: "everyone" } },
    );
  });

  it("sends the audience with the secret and a timeout", async () => {
    const fetcher = vi.fn(async () => new Response("{}"));
    await pushNotificationRefetch(
      { clerkIds: ["user_a"], type: "users" },
      {
        apiUrl: "https://api.test/",
        fetcher,
        logger: { warn: vi.fn() },
        secret,
      },
    );
    const [url, init] = fetcher.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://api.test/api/v0/notifications/push");
    expect(init.headers).toMatchObject({ authorization: `Bearer ${secret}` });
    expect(JSON.parse(String(init.body))).toEqual({
      clerkIds: ["user_a"],
      type: "users",
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("logs a failed push without throwing or logging recipients", async () => {
    const warn = vi.fn();
    for (const fetcher of [
      vi.fn(async () => new Response("", { status: 401 })),
      vi.fn(async () => {
        throw new Error("timeout");
      }),
    ]) {
      await expect(
        pushNotificationRefetch(
          { clerkIds: ["user_a"], type: "users" },
          { apiUrl: "https://api.test", fetcher, logger: { warn }, secret },
        ),
      ).resolves.toBeUndefined();
    }
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      loggerMessages.web.notificationsPushFailed,
      expect.objectContaining({ attributes: { audience: "users" } }),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain("user_a");
  });
});
