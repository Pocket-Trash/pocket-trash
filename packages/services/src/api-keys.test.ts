import { describe, expect, it, vi } from "vitest";
import { revokeUserApiKeys } from "./api-keys.js";

describe("revokeUserApiKeys", () => {
  it("revokes until Clerk lists no valid keys", async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ id: "ak_0" }, { id: "ak_1" }] })
      .mockResolvedValueOnce({ data: [{ id: "ak_2" }] })
      .mockResolvedValueOnce({ data: [] });
    const revoke = vi.fn().mockResolvedValue({});

    await expect(
      revokeUserApiKeys({ list, revoke }, "user_123", "user_banned"),
    ).resolves.toBe(3);

    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ subject: "user_123" }),
    );
    expect(revoke.mock.calls).toEqual(
      ["ak_0", "ak_1", "ak_2"].map((apiKeyId) => [
        { apiKeyId, revocationReason: "user_banned" },
      ]),
    );
  });

  it("fails instead of looping when Clerk still lists a revoked key", async () => {
    const list = vi.fn().mockResolvedValue({ data: [{ id: "ak_0" }] });

    await expect(
      revokeUserApiKeys(
        { list, revoke: vi.fn().mockResolvedValue({}) },
        "user_123",
        "user_banned",
      ),
    ).rejects.toThrow();
    expect(list).toHaveBeenCalledTimes(2);
  });
});
