import { expect, it, vi } from "vitest";
import { MatthewRequestGate } from "./budget.js";

it("shares a twelve-second budget across concurrent live, backfill, and redirect requests", async () => {
  let now = 0;
  let expires = 0;
  let owner = "";
  const starts: number[] = [];
  const store = {
    eval: vi.fn(
      async (
        _script: string,
        _keys: number,
        _key: string,
        token: string,
        cooldown?: number,
      ) => {
        if (cooldown !== undefined) {
          if (owner !== token) return 0;
          expires = now + cooldown;
          return 1;
        }
        if (expires > now) return Math.max(1, Math.min(expires - now, 1000));
        owner = token;
        expires = now + 65_000;
        return 0;
      },
    ),
  };
  const gate = new MatthewRequestGate({
    store: store as never,
    /** Advances the fake clock.
     * @param milliseconds - Required cooldown.
     */
    wait: async (milliseconds) => {
      now += milliseconds;
    },
    /** Records a source request start.
     * @returns Successful fixture response.
     */
    request: async () => {
      starts.push(now);
      return new Response("ok");
    },
  });
  await Promise.all([
    gate.request("https://www.matthewmartinmakes.com/shop"),
    gate.request(
      "https://web.archive.org/web/2019/http://www.mcmpens.com/theshop",
    ),
    gate.request("https://www.matthewmartinmakes.com/shop/p/redirect"),
  ]);
  expect(starts).toHaveLength(3);
  expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(12_000);
  expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(12_000);
  expect(new Set(store.eval.mock.calls.map((call) => call[2])).size).toBe(1);
});

it("preserves a longer Retry-After cooldown and never starts HTTP without a valid lease", async () => {
  const store = {
    eval: vi.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(1),
  };
  const request = vi.fn(
    async () =>
      new Response("", { status: 429, headers: { "retry-after": "120" } }),
  );
  await new MatthewRequestGate({ store: store as never, request }).request(
    "https://www.matthewmartinmakes.com/shop",
  );
  expect(store.eval.mock.calls[1]?.at(-1)).toBe(120_000);
  const invalid = { eval: vi.fn(async () => null) };
  await expect(
    new MatthewRequestGate({ store: invalid as never, request }).request(
      "https://www.matthewmartinmakes.com/shop",
    ),
  ).rejects.toThrow("Invalid");
  expect(request).toHaveBeenCalledTimes(1);
});

it("cancels while waiting without making another maker request", async () => {
  const controller = new AbortController();
  const request = vi.fn(async () => new Response("ok"));
  const store = { eval: vi.fn(async () => 1000) };
  const gate = new MatthewRequestGate({
    store: store as never,
    request,
    /** Cancels before another lease attempt.
     * @rejects With the caller's cancellation reason.
     */
    wait: async () => {
      controller.abort();
      controller.signal.throwIfAborted();
    },
  });
  await expect(
    gate.request("https://www.matthewmartinmakes.com/shop", {
      signal: controller.signal,
    }),
  ).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});

it.each([429, 503])(
  "shares a default one-minute backoff for HTTP %s without Retry-After",
  async (status) => {
    const store = {
      eval: vi.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(1),
    };
    const request = vi.fn(async () => new Response(null, { status }));
    await new MatthewRequestGate({ store: store as never, request }).request(
      "https://www.matthewmartinmakes.com/shop",
    );
    expect(store.eval.mock.calls[1]?.at(-1)).toBe(60_000);
  },
);
