import { ClerkAPIResponseError } from "@clerk/backend/errors";
import { describe, expect, it, type Mock, vi } from "vitest";
import { createErasureOperations, drainErasureQueue } from "./erasure.js";

/** Reusable self-service erasure request fixture. */
const request = {
  id: "request_123",
  initiator: "self" as const,
  subjectHmac: "a".repeat(64),
  targetClerkId: "user_123",
};

describe("erasure runtime", () => {
  it("deletes Clerk last, accepts an absent user and its keys, and verifies absence", async () => {
    const deleteUser = vi.fn().mockRejectedValue(missingClerkUser());
    const getUser = vi.fn().mockRejectedValue(missingClerkUser());
    const eraseDatabase = vi.fn();
    const makeAccountInaccessible = vi.fn();
    const eraseAccountObjects = vi.fn();
    const snapshotErasureTargets = vi.fn();
    const operations = createErasureOperations({
      apiKeys: {
        list: vi.fn().mockRejectedValue(missingClerkUser()),
        revoke: vi.fn(),
      },
      clerk: { deleteUser, getUser },
      erasure: { eraseDatabase, makeAccountInaccessible },
      /**
       * Returns the fixed retention timestamp used by assertions.
       *
       * @returns Deterministic test time.
       */
      now: () => new Date("2026-09-29T12:00:00.000Z"),
      storage: { eraseAccountObjects, snapshotErasureTargets },
    });

    await operations.snapshot(request);
    await operations.inaccessible(request);
    await operations.storage(request);
    await operations.database(request);
    await expect(operations.providers(request)).resolves.toMatchObject({
      exceptions: expect.arrayContaining([
        expect.objectContaining({ code: "axiom_30_days" }),
        expect.objectContaining({ code: "clerk_deletion_3_days" }),
        expect.objectContaining({ code: "neon_history_6_hours" }),
      ]),
    });
    await expect(operations.verify(request)).resolves.toBeUndefined();

    expect(snapshotErasureTargets).toHaveBeenCalledWith(
      "request_123",
      "user_123",
    );
    expect(eraseAccountObjects).toHaveBeenCalledWith("request_123", "user_123");
    expect(deleteUser).toHaveBeenCalledWith("user_123");
    expect(getUser).toHaveBeenCalledWith("user_123");
  });

  it("drains only the bounded due queue", async () => {
    const processDue = vi.fn().mockResolvedValue(true);
    await expect(
      drainErasureQueue({ processDue } as never, {} as never, 3),
    ).resolves.toBe(3);
    expect(processDue).toHaveBeenCalledTimes(3);
  });

  it("does not treat other Clerk failures as deletion", async () => {
    const clerkFailure = new ClerkAPIResponseError("Unavailable", {
      data: [],
      status: 503,
    });
    const operations = createErasureOperations({
      apiKeys: noApiKeys(),
      clerk: {
        deleteUser: vi.fn().mockRejectedValue(clerkFailure),
        getUser: vi.fn().mockRejectedValue(clerkFailure),
      },
      erasure: {
        eraseDatabase: vi.fn(),
        makeAccountInaccessible: vi.fn(),
      },
      storage: {
        eraseAccountObjects: vi.fn(),
        snapshotErasureTargets: vi.fn(),
      },
    });

    await expect(operations.providers(request)).rejects.toMatchObject({
      code: "clerk_delete_failed",
    });
    await expect(operations.verify(request)).rejects.toMatchObject({
      code: "clerk_verification_failed",
    });
  });

  it("revokes every API key page before deleting the Clerk user", async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ id: "ak_0" }, { id: "ak_1" }] })
      .mockResolvedValueOnce({ data: [{ id: "ak_2" }] })
      .mockResolvedValueOnce({ data: [] });
    const revoke = vi.fn().mockResolvedValue({});
    const deleteUser = vi.fn().mockResolvedValue({});

    await operationsWith(list, revoke, deleteUser).providers(request);

    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ subject: "user_123" }),
    );
    expect(revoke.mock.calls).toEqual(
      ["ak_0", "ak_1", "ak_2"].map((apiKeyId) => [
        expect.objectContaining({ apiKeyId }),
      ]),
    );
    expect(Math.max(...revoke.mock.invocationCallOrder)).toBeLessThan(
      deleteUser.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("keeps the user when a revoke fails and finishes on retry", async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ id: "ak_0" }, { id: "ak_1" }] })
      .mockResolvedValueOnce({ data: [{ id: "ak_1" }] })
      .mockResolvedValueOnce({ data: [] });
    const revoke = vi
      .fn()
      .mockRejectedValueOnce(missingClerkUser())
      .mockResolvedValue({});
    const deleteUser = vi.fn().mockResolvedValue({});
    const operations = operationsWith(list, revoke, deleteUser);

    await expect(operations.providers(request)).rejects.toMatchObject({
      code: "clerk_api_key_revoke_failed",
      retryable: true,
    });
    expect(deleteUser).not.toHaveBeenCalled();

    revoke.mockClear();
    await operations.providers(request);
    expect(revoke).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ apiKeyId: "ak_1" }),
    );
    expect(revoke.mock.invocationCallOrder[0] ?? Infinity).toBeLessThan(
      deleteUser.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("fails instead of looping when Clerk still lists a revoked key", async () => {
    const list = vi.fn().mockResolvedValue({ data: [{ id: "ak_0" }] });
    const deleteUser = vi.fn();

    await expect(
      operationsWith(list, vi.fn().mockResolvedValue({}), deleteUser).providers(
        request,
      ),
    ).rejects.toMatchObject({ code: "clerk_api_key_revoke_failed" });
    expect(deleteUser).not.toHaveBeenCalled();
  });
});

/**
 * Creates erasure operations around test Clerk API key and user clients.
 *
 * @param list - Clerk API key list double.
 * @param revoke - Clerk API key revoke double.
 * @param deleteUser - Clerk user deletion double.
 * @returns Erasure operations under test.
 */
function operationsWith(list: Mock, revoke: Mock, deleteUser: Mock) {
  return createErasureOperations({
    apiKeys: { list, revoke } as never,
    clerk: { deleteUser: deleteUser as never, getUser: vi.fn() },
    erasure: { eraseDatabase: vi.fn(), makeAccountInaccessible: vi.fn() },
    storage: {
      eraseAccountObjects: vi.fn(),
      snapshotErasureTargets: vi.fn(),
    },
  });
}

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

/**
 * Creates the Clerk SDK error returned for an absent user.
 *
 * @returns Clerk 404 response error.
 */
function missingClerkUser() {
  return new ClerkAPIResponseError("Not found", {
    data: [],
    status: 404,
  });
}
