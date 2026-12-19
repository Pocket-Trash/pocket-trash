import { describe, expect, it, vi } from "vitest";
import { parseUserBanInput, reconcileClerkBanState } from "./user-bans";

describe("user ban workflow", () => {
  it("requires a normalized bounded decision reason", () => {
    expect(
      parseUserBanInput({
        banned: true,
        reason: " Repeated abuse ",
        targetClerkId: " user_123 ",
      }),
    ).toEqual({
      banned: true,
      reason: "Repeated abuse",
      targetClerkId: "user_123",
    });
    expect(() =>
      parseUserBanInput({
        banned: true,
        reason: "   ",
        targetClerkId: "user_123",
      }),
    ).toThrow();
  });

  it("calls Clerk only when its state differs", async () => {
    const getUser = vi.fn(async () => ({ banned: true }));
    getUser
      .mockResolvedValueOnce({ banned: true })
      .mockResolvedValueOnce({ banned: true });
    const users = {
      banUser: vi.fn(async () => undefined),
      getUser,
      unbanUser: vi.fn(async () => undefined),
    };

    await reconcileClerkBanState(users, noApiKeys(), "user_123", true);
    await reconcileClerkBanState(users, noApiKeys(), "user_123", false);

    expect(users.banUser).not.toHaveBeenCalled();
    expect(users.unbanUser).toHaveBeenCalledWith("user_123");
  });

  it("revokes API keys on every ban attempt, including a retry", async () => {
    const users = {
      banUser: vi.fn().mockResolvedValue(undefined),
      getUser: vi.fn().mockResolvedValue({ banned: true }),
      unbanUser: vi.fn(),
    };
    const apiKeys = {
      list: vi
        .fn()
        .mockResolvedValueOnce({ data: [{ id: "ak_0" }] })
        .mockResolvedValueOnce({ data: [] }),
      revoke: vi.fn().mockResolvedValue({}),
    };

    await reconcileClerkBanState(users, apiKeys, "user_123", true);

    expect(users.banUser).not.toHaveBeenCalled();
    expect(apiKeys.revoke).toHaveBeenCalledWith(
      expect.objectContaining({ apiKeyId: "ak_0" }),
    );
  });

  it("rejects a ban whose revoke fails so staff can retry", async () => {
    const users = {
      banUser: vi.fn().mockResolvedValue(undefined),
      getUser: vi.fn().mockResolvedValue({ banned: false }),
      unbanUser: vi.fn(),
    };
    const apiKeys = {
      list: vi.fn().mockResolvedValue({ data: [{ id: "ak_0" }] }),
      revoke: vi.fn().mockRejectedValue(new Error("Clerk unavailable")),
    };

    await expect(
      reconcileClerkBanState(users, apiKeys, "user_123", true),
    ).rejects.toThrow();
    expect(users.banUser).toHaveBeenCalledWith("user_123");
  });

  it("finishes a partial revoke on retry without banning again", async () => {
    const users = {
      banUser: vi.fn().mockResolvedValue(undefined),
      getUser: vi
        .fn()
        .mockResolvedValueOnce({ banned: false })
        .mockResolvedValueOnce({ banned: true }),
      unbanUser: vi.fn(),
    };
    const apiKeys = {
      list: vi
        .fn()
        .mockResolvedValueOnce({ data: [{ id: "ak_a" }, { id: "ak_b" }] })
        .mockResolvedValueOnce({ data: [{ id: "ak_b" }] })
        .mockResolvedValueOnce({ data: [] }),
      revoke: vi
        .fn()
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error("Clerk unavailable"))
        .mockResolvedValueOnce({}),
    };

    await expect(
      reconcileClerkBanState(users, apiKeys, "user_123", true),
    ).rejects.toThrow();
    apiKeys.revoke.mockClear();
    await reconcileClerkBanState(users, apiKeys, "user_123", true);

    expect(apiKeys.revoke).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ apiKeyId: "ak_b" }),
    );
    expect(users.banUser).toHaveBeenCalledOnce();
  });

  it("does not touch API keys when unbanning", async () => {
    const apiKeys = noApiKeys();
    await reconcileClerkBanState(
      {
        banUser: vi.fn(),
        getUser: vi.fn().mockResolvedValue({ banned: true }),
        unbanUser: vi.fn().mockResolvedValue(undefined),
      },
      apiKeys,
      "user_123",
      false,
    );
    expect(apiKeys.list).not.toHaveBeenCalled();
  });
});

/**
 * Creates a Clerk API key client for a user with no keys.
 *
 * @returns API key client double with an empty list.
 */
function noApiKeys() {
  return {
    list: vi.fn().mockResolvedValue({ data: [] }),
    revoke: vi.fn(),
  };
}
