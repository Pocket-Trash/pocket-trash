import { describe, expect, it, vi } from "vitest";
import { revokeBannedUserApiKeys } from "./revoke-banned-user-api-keys.js";

describe("revokeBannedUserApiKeys", () => {
  it("revokes keys of banned users across pages and counts failures", async () => {
    const getUserList = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          { banned: true, id: "user_banned" },
          { banned: false, id: "user_active" },
        ],
        totalCount: 3,
      })
      .mockResolvedValueOnce({
        data: [{ banned: true, id: "user_failing" }],
        totalCount: 3,
      });
    const list = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ id: "ak_0" }] })
      .mockResolvedValueOnce({ data: [] })
      .mockRejectedValueOnce(new Error("Clerk unavailable"));
    const revoke = vi.fn().mockResolvedValue({});

    await expect(
      revokeBannedUserApiKeys({ getUserList }, { list, revoke }),
    ).resolves.toEqual({ banned: 2, failed: 1, revoked: 1 });

    expect(getUserList).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: 2 }),
    );
    expect(list).not.toHaveBeenCalledWith(
      expect.objectContaining({ subject: "user_active" }),
    );
    expect(revoke).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ apiKeyId: "ak_0" }),
    );
  });
});
