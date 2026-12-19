/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { attachImageLinkRenewal } from "./image-link-renewal";

/** Fixed client clock: 2033-05-18T03:33:20Z. */
const now = 2_000_000_000_000;

/**
 * Builds a signed CDN image link.
 *
 * @param path - Image path.
 * @param expires - Unix expiry in seconds.
 * @returns Signed image link.
 */
function signed(path: string, expires: number) {
  return `https://cdn.example.test/${path}?token=HS256-abc&expires=${expires}&token_ignore_params=true&format=webp`;
}

/** Expiry one minute before the fixed clock. */
const expired = now / 1000 - 60;

/**
 * Mounts a container with renewal attached.
 *
 * @param routeId - Deepest matched route ID.
 * @returns Container, reload spy, and an image-failure helper.
 */
function setup(routeId = "/products/$productTypeSlug/$productSlug") {
  const node = document.createElement("div");
  document.body.append(node);
  const invalidate = vi.fn(async () => undefined);
  const detach = attachImageLinkRenewal(node, {
    invalidate,
    state: { matches: [{ routeId: "__root__" }, { routeId }] },
  });
  /**
   * Fires an image load failure inside the container.
   *
   * @param src - Failed image link.
   */
  const fail = (src: string) => {
    const image = document.createElement("img");
    image.src = src;
    node.append(image);
    image.dispatchEvent(new Event("error"));
  };
  return { detach, fail, invalidate };
}

describe("attachImageLinkRenewal", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("reloads page data once when an image fails with an expired link", () => {
    vi.useFakeTimers({ now });
    const { fail, invalidate } = setup();
    fail(signed("images/products/1/a.jpg", expired));
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ sync: true });
  });

  it("treats a link within 15 seconds of expiry as expired", () => {
    vi.useFakeTimers({ now });
    const { fail, invalidate } = setup();
    fail(signed("images/products/1/a.jpg", now / 1000 + 10));
    expect(invalidate).toHaveBeenCalledOnce();
  });

  it("does not reload while offline or for a link without an expiry", () => {
    vi.useFakeTimers({ now });
    const { fail, invalidate } = setup();
    fail("https://cdn.example.test/images/products/1/a.jpg?token=HS256-abc");
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    fail(signed("images/products/1/b.jpg", expired));
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("reloads once for several images failing together", () => {
    vi.useFakeTimers({ now });
    const { fail, invalidate } = setup();
    fail(signed("images/products/1/a.jpg", expired));
    fail(signed("images/products/1/b.jpg", expired));
    fail(signed("images/products/2/c.jpg", expired));
    expect(invalidate).toHaveBeenCalledOnce();
  });

  it("shares one reload until its fresh links arrive", async () => {
    vi.useFakeTimers({ now });
    const { fail, invalidate } = setup();
    /** Resolves the pending reload. */
    let finish = () => {};
    invalidate.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finish = () => resolve(undefined);
        }),
    );
    fail(signed("images/products/1/a.jpg", expired));
    await vi.advanceTimersByTimeAsync(300);
    fail(signed("images/products/1/b.jpg", expired));
    expect(invalidate).toHaveBeenCalledOnce();
    finish();
    await vi.advanceTimersByTimeAsync(0);
    fail(signed("images/products/1/c.jpg", expired));
    expect(invalidate).toHaveBeenCalledTimes(2);
  });

  it("ignores failures whose link has not expired or is unsigned", () => {
    vi.useFakeTimers({ now });
    const { fail, invalidate } = setup();
    fail(signed("images/products/1/a.jpg", now / 1000 + 60));
    fail("https://cdn.example.test/assets/static/no-image.png");
    fail("https://img.clerk.com/eyJhbGciOi");
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("does not renew the same image again within one link lifetime", async () => {
    vi.useFakeTimers({ now });
    const { fail, invalidate } = setup();
    fail(signed("images/products/1/a.jpg", expired));
    await vi.advanceTimersByTimeAsync(1_000);
    // A skewed client clock makes the renewed link look expired too.
    fail(signed("images/products/1/a.jpg", expired + 1));
    expect(invalidate).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(120_000);
    fail(signed("images/products/1/a.jpg", now / 1000 + 100));
    expect(invalidate).toHaveBeenCalledTimes(2);
  });

  it("never reloads on add and edit pages", () => {
    vi.useFakeTimers({ now });
    for (const routeId of [
      "/products/add",
      "/products/$productTypeSlug/$productSlug_/edit",
      "/collections/edit/$collectionItemId",
      "/resources/$resourceId_/versions/new",
    ]) {
      const { fail, invalidate } = setup(routeId);
      fail(signed("images/products/1/a.jpg", expired));
      expect(invalidate).not.toHaveBeenCalled();
    }
  });

  it("stops listening when detached", () => {
    vi.useFakeTimers({ now });
    const { detach, fail, invalidate } = setup();
    detach();
    fail(signed("images/products/1/a.jpg", expired));
    expect(invalidate).not.toHaveBeenCalled();
  });
});
