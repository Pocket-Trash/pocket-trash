import { describe, expect, it, vi } from "vitest";
import type { createRedisConnection } from "../queue/redis.js";
import { createMatthewImageFetch } from "./images.js";

/** Creates atomic lease responses without timers or real Redis/network access.
 * @returns Request-budget store and captured coordination calls.
 */
function budget() {
  const evaluate = vi.fn(async (script: string) =>
    script.includes("NX") ? 0 : 1,
  );
  return {
    evaluate,
    store: { eval: evaluate } as unknown as Pick<
      ReturnType<typeof createRedisConnection>,
      "eval"
    >,
  };
}

describe("Matthew shared-service image transport", () => {
  it("budgets robots, media, and every maker-to-CDN redirect without forwarding storage credentials", async () => {
    const { store, evaluate } = budget();
    const responses = [
      new Response("User-agent: *\nAllow: /"),
      new Response(null, {
        status: 302,
        headers: { location: "https://images.squarespace-cdn.com/photo.png" },
      }),
      new Response("", { status: 404 }),
      new Response(new Uint8Array([1, 2, 3]), {
        headers: { "content-type": "image/png" },
      }),
    ];
    const request = vi.fn<typeof fetch>(async () => {
      const response = responses.shift();
      if (!response) throw new Error("Unexpected request.");
      return response;
    });
    const fetchImage = createMatthewImageFetch(
      store,
      "https://storage.example",
      request,
    );
    const result = await fetchImage(
      "https://www.matthewmartinmakes.com/photo.png",
      { signal: AbortSignal.timeout(1000) },
    );
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      "https://www.matthewmartinmakes.com/robots.txt",
      "https://www.matthewmartinmakes.com/photo.png",
      "https://images.squarespace-cdn.com/robots.txt",
      "https://images.squarespace-cdn.com/photo.png",
    ]);
    expect(
      request.mock.calls.every(
        ([, init]) =>
          init?.redirect === "manual" &&
          !new Headers(init.headers).has("AccessKey"),
      ),
    ).toBe(true);
    expect(evaluate).toHaveBeenCalledTimes(8);
    expect(
      new Set(evaluate.mock.calls.map((args: unknown[]) => args[2])),
    ).toEqual(new Set(["scraper:matthew-martin:request-budget:v1"]));
  });

  it("blocks robots exclusions and redirects outside known public media hosts", async () => {
    const { store } = budget();
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("User-agent: *\nDisallow: /photo.png"),
      );
    await expect(
      createMatthewImageFetch(
        store,
        undefined,
        request,
      )("https://www.matthewmartinmakes.com/photo.png"),
    ).rejects.toThrow("robots");
    expect(request).toHaveBeenCalledTimes(1);
    request
      .mockReset()
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://unknown.example/private" },
        }),
      );
    await expect(
      createMatthewImageFetch(
        store,
        undefined,
        request,
      )("https://images.squarespace-cdn.com/photo.png"),
    ).rejects.toThrow("boundary");
    expect(request).toHaveBeenCalledTimes(2);
    await expect(
      createMatthewImageFetch(
        store,
        undefined,
        request,
      )("https://unknown.example/photo.png"),
    ).rejects.toThrow("boundary");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("keeps authenticated storage writes service-owned and outside the source budget", async () => {
    const { store, evaluate } = budget();
    const request = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 201 }),
    );
    await createMatthewImageFetch(
      store,
      "https://storage.example",
      request,
    )("https://storage.example/zone/photo.png", {
      method: "PUT",
      headers: { AccessKey: "test-key" },
      body: new Uint8Array([1]),
    });
    expect(request).toHaveBeenCalledWith(
      "https://storage.example/zone/photo.png",
      expect.objectContaining({ method: "PUT", redirect: "error" }),
    );
    expect(evaluate).not.toHaveBeenCalled();
  });
});
