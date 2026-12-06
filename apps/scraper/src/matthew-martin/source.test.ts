import { describe, expect, it, vi } from "vitest";
import { MatthewSourceClient, retryAfterMs, robotsAllows } from "./source.js";

/** Creates a deterministic source client with no real network or waiting.
 * @param responses - Responses in request order.
 * @returns Source client and captured HTTP calls.
 */
function client(responses: Response[]) {
  const fetcher = vi.fn(async () => {
    const response = responses.shift();
    if (!response) throw new Error("Unexpected network request");
    return response;
  });
  return { fetcher, source: new MatthewSourceClient({ request: fetcher }) };
}

describe("Matthew public source requests", () => {
  it("checks robots and counts each explicit redirect as a separate request", async () => {
    const { source, fetcher } = client([
      new Response("User-agent: *\nDisallow: /api/\n"),
      new Response(null, {
        status: 302,
        headers: { location: "/shop/p/current" },
      }),
      new Response("<h1>OG1 #354 Fountain</h1>"),
    ]);
    const result = await source.read(
      "https://www.matthewmartinmakes.com/shop/p/old",
    );
    expect(result.status).toBe("ok");
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls.map((args: unknown[]) => args[0])).toEqual([
      "https://www.matthewmartinmakes.com/robots.txt",
      "https://www.matthewmartinmakes.com/shop/p/old",
      "https://www.matthewmartinmakes.com/shop/p/current",
    ]);
    expect(
      fetcher.mock.calls.every(
        (args: unknown[]) => (args[1] as RequestInit).redirect === "manual",
      ),
    ).toBe(true);
  });

  it("does not request blocked paths or Squarespace JSON endpoints", async () => {
    const { source, fetcher } = client([
      new Response("User-agent: *\nDisallow: /shop/p/hidden\n"),
    ]);
    expect(
      (await source.read("https://www.matthewmartinmakes.com/shop/p/hidden"))
        .status,
    ).toBe("robots-blocked");
    expect(
      (
        await source.read(
          "https://www.matthewmartinmakes.com/shop/p/a?format=json",
        )
      ).status,
    ).toBe("robots-blocked");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("records hard and soft 404s without treating them as retryable", async () => {
    const { source, fetcher } = client([
      new Response("", { status: 404 }),
      new Response("", { status: 404 }),
      new Response(
        "<title>Page not found</title><h1>Sorry, this page could not be found</h1>",
      ),
    ]);
    expect(
      (await source.read("https://www.matthewmartinmakes.com/shop/p/og1-250"))
        .status,
    ).toBe("not-found");
    expect(
      (await source.read("https://www.matthewmartinmakes.com/shop/p/og1-251"))
        .status,
    ).toBe("soft-404");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("preserves Retry-After as a resumable transient outcome", async () => {
    const { source, fetcher } = client([
      new Response("", { status: 404 }),
      new Response("", { status: 429, headers: { "retry-after": "120" } }),
    ]);
    const result = await source.read(
      "https://www.matthewmartinmakes.com/shop/p/og1-1",
    );
    expect(result.status).toBe("transient");
    expect(result.retryAfterMs).toBe(120_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("records transport failures even when a transport throws no Error object", async () => {
    const source = new MatthewSourceClient({
      request: vi.fn().mockRejectedValue(null),
    });
    expect(
      await source.read("https://www.matthewmartinmakes.com/shop/p/og1-1"),
    ).toMatchObject({
      status: "transient",
      httpStatus: 0,
      retryAfterMs: 60_000,
    });
  });

  it("stops at the request cap and honors cancellation before HTTP", async () => {
    const fetcher = vi.fn(async () => new Response("", { status: 404 }));
    const source = new MatthewSourceClient({
      request: fetcher,
      requestLimit: 1,
    });
    await expect(
      source.read("https://www.matthewmartinmakes.com/shop/p/og1-1"),
    ).rejects.toThrow("request limit");
    const controller = new AbortController();
    controller.abort();
    await expect(
      new MatthewSourceClient({
        request: fetcher,
        signal: controller.signal,
      }).read("https://www.matthewmartinmakes.com/shop/p/og1-1"),
    ).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

it("uses the longest robots match and supports explicit allow exceptions", () => {
  const robots =
    "User-agent: *\nDisallow: /shop/\nAllow: /shop/p/\nDisallow: /shop/p/private*\nUser-agent: PocketTrashScraper\nDisallow: /api/\n";
  expect(robotsAllows(robots, "/api/products")).toBe(false);
  expect(
    robotsAllows(
      "User-agent: *\nDisallow: /shop/\nAllow: /shop/p/",
      "/shop/p/a",
    ),
  ).toBe(true);
  expect(
    robotsAllows(
      "User-agent: *\nDisallow: /shop/\nAllow: /shop/p/",
      "/shop/index",
    ),
  ).toBe(false);
  expect(
    retryAfterMs(
      "Wed, 01 Jan 2025 00:02:00 GMT",
      Date.parse("2025-01-01T00:00:00Z"),
    ),
  ).toBe(120_000);
});
