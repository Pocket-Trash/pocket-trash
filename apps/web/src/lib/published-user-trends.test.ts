import { beforeEach, describe, expect, it, vi } from "vitest";

/** Direct server-function input used by the test builder. */
type ServerFunctionInput = {
  /** Untrusted request data. */
  data: unknown;
};

/** Collection owners the service returns. */
const listOwners = vi.hoisted(() => vi.fn());
/** Public status items lookup. */
const listPublicStatusItems = vi.hoisted(() => vi.fn());

vi.mock("@/lib/services", () => ({
  s: { db: { collections: { listOwners, listPublicStatusItems } } },
}));
// No CDN credentials: image links stay unsigned.
vi.mock("@/env/server", () => ({ serverEnv: {} }));
vi.mock("@tanstack/react-start", () => ({
  /**
   * Exposes validated server handlers directly for unit tests.
   *
   * @returns Minimal server-function builder.
   */
  createServerFn() {
    return {
      /**
       * Exposes a handler that takes no input.
       *
       * @param handler - Handler under test.
       * @returns Directly callable handler.
       */
      handler(handler: CallableFunction) {
        return () => handler({});
      },
      /**
       * Applies the validator before exposing a handler.
       *
       * @param validator - Input validator under test.
       * @returns Minimal validated handler builder.
       */
      validator(validator: CallableFunction) {
        return {
          /**
           * Exposes the validated server handler.
           *
           * @param handler - Validated handler under test.
           * @returns Directly callable handler.
           */
          handler(handler: CallableFunction) {
            return (input: ServerFunctionInput) =>
              handler({ data: validator(input.data) });
          },
        };
      },
    };
  },
}));

import { getPublishedUserTrends } from "./catalog-api";

/**
 * Builds a public collection owner.
 *
 * @param username - Public username.
 * @param publishTrends - Whether the owner publishes trends.
 * @returns Owner.
 */
function owner(username: string, publishTrends: boolean) {
  // Owners are listed from their public collections, so each has one.
  return {
    collections: [{ coverImage: null, coverImages: [], id: 1 }],
    items: [],
    publishTrends,
    username,
  };
}

describe("getPublishedUserTrends", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns a public profile only while it publishes trends", async () => {
    listOwners.mockResolvedValue([
      owner("hidden", false),
      owner("shown", true),
    ]);
    listPublicStatusItems.mockResolvedValue([]);

    await expect(
      getPublishedUserTrends({ data: { username: "hidden" } }),
    ).resolves.toBeNull();
    await expect(
      getPublishedUserTrends({ data: { username: "missing" } }),
    ).resolves.toBeNull();
    expect(listPublicStatusItems).not.toHaveBeenCalled();
    await expect(
      getPublishedUserTrends({ data: { username: "shown" } }),
    ).resolves.toMatchObject({ statusItems: [], username: "shown" });
  });
});
