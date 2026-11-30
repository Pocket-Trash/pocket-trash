import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import type { createRedisConnection } from "../queue/redis.js";
import { type MatthewRequest, retryAfterMs } from "./source.js";

/** One global maker/archive request lease, shared by live, backfill, and image work. */
const budgetKey = "scraper:matthew-martin:request-budget:v1";
/** Atomically acquires a bounded request lease or returns a short polling delay. */
const acquireScript = `
if redis.call('SET', KEYS[1], ARGV[1], 'NX', 'PX', 65000) then return 0 end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then redis.call('PEXPIRE', KEYS[1], 65000); return 1000 end
if redis.call('GET', KEYS[1]) == 'cooldown' then return math.max(1, ttl) end
return math.max(1, math.min(ttl, 1000))`;
/** Keeps the lease for a full cooldown after response headers or transport failure. */
const releaseScript = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], 'cooldown', 'PX', ARGV[2]); return 1`;

/** Distributed request-start budget with cancellation and server-requested cooldowns. */
export class MatthewRequestGate {
  /** Redis operations scoped to the source's coordination key. */
  private readonly store: Pick<
    ReturnType<typeof createRedisConnection>,
    "eval"
  >;
  /** Native or injected HTTP transport. */
  private readonly transport: MatthewRequest;
  /** Cancellable timer used between lease attempts.
   * @param milliseconds - Requested wait duration.
   * @param signal - Caller cancellation.
   * @returns Completion after waiting.
   */
  private readonly wait: (
    milliseconds: number,
    signal?: AbortSignal,
  ) => Promise<void>;

  /** Creates a shared budget; no connection or HTTP request starts here.
   * @param options - Existing Redis connection and optional test transports.
   */
  constructor(options: {
    /** Existing source coordination connection. */
    store: Pick<ReturnType<typeof createRedisConnection>, "eval">;
    /** Optional HTTP transport for deterministic tests. */
    request?: MatthewRequest;
    /** Optional deterministic clock advancement.
     * @param milliseconds - Required wait duration.
     * @param signal - Caller cancellation.
     * @returns Completion after waiting.
     */
    wait?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
  }) {
    this.store = options.store;
    this.transport = options.request ?? fetch;
    this.wait =
      options.wait ??
      (async (milliseconds, signal) => {
        await setTimeout(milliseconds, undefined, { signal });
      });
  }

  /** Fetches under one exclusive lease, then enforces at least twelve seconds of cooldown.
   * @param url - Reviewed maker or archive URL.
   * @param init - Explicit redirect policy and optional caller cancellation.
   * @returns The HTTP response after its cooldown has been recorded.
   * @rejects When cancellation, coordination, request timeout, or transport fails.
   */
  async request(url: string, init: RequestInit = {}): Promise<Response> {
    const signal = init.signal ?? undefined;
    const token = randomUUID();
    for (;;) {
      signal?.throwIfAborted();
      const delay = await this.store.eval(acquireScript, 1, budgetKey, token);
      if (typeof delay !== "number" || !Number.isInteger(delay) || delay < 0)
        throw new Error("Invalid Matthew request-budget lease result.");
      if (delay === 0) break;
      if (delay > 60_000)
        throw Object.assign(
          new Error("Matthew source is paused by Retry-After."),
          { retryAfterMs: delay, httpStatus: 429 },
        );
      await this.wait(Math.min(delay, 1000), signal);
    }
    let response: Response | undefined;
    let cooldown = 12_000;
    try {
      signal?.throwIfAborted();
      response = await this.transport(url, {
        ...init,
        redirect: "manual",
        signal: AbortSignal.any([
          AbortSignal.timeout(20_000),
          ...(signal ? [signal] : []),
        ]),
      });
      if (response.status === 429 || response.status >= 500)
        cooldown = Math.max(
          cooldown,
          retryAfterMs(response.headers.get("retry-after")) ?? 60_000,
        );
      return response;
    } finally {
      try {
        const retained = await this.store.eval(
          releaseScript,
          1,
          budgetKey,
          token,
          cooldown,
        );
        if (retained !== 1)
          throw new Error("Matthew request-budget lease was lost.");
      } catch (error) {
        await response?.body?.cancel();
        throw error;
      }
    }
  }
}
