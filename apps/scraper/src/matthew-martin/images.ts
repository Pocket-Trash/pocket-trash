import type { createRedisConnection } from "../queue/redis.js";
import { MatthewRequestGate } from "./budget.js";
import { MatthewSourceClient } from "./source.js";
import { isMatthewImageUrl } from "./urls.js";

/** Routes source downloads through robots and the global budget, while preserving service-owned Bunny writes.
 * @param redis - Existing deployment coordination connection.
 * @param storageEndpoint - Configured authenticated object-storage endpoint.
 * @param transport - Native fetch or deterministic test transport.
 * @returns Fetch boundary injected into the shared image service for Matthew jobs only.
 * @rejects The returned fetch rejects source-policy, storage, or request failures.
 */
export function createMatthewImageFetch(
  redis: Pick<ReturnType<typeof createRedisConnection>, "eval">,
  storageEndpoint: string | undefined,
  transport: typeof fetch = fetch,
): typeof fetch {
  const gate = new MatthewRequestGate({ store: redis, request: transport });
  const storageOrigin = storageEndpoint
    ? new URL(storageEndpoint).origin
    : undefined;
  return async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (
      new URL(url).origin === storageOrigin &&
      new Headers(init?.headers).has("AccessKey")
    )
      return await transport(input, { ...init, redirect: "error" });
    if (!isMatthewImageUrl(url))
      throw new Error("Matthew image is outside the public source boundary.");
    return await new MatthewSourceClient({
      /** Budgets a source read without passing storage credentials.
       * @param value - Reviewed public source URL.
       * @param options - Redirect policy and cancellation.
       * @returns Streaming HTTP response.
       * @rejects When Redis coordination or transport fails.
       */
      request: (value, options) => gate.request(value, options),
      signal: init?.signal ?? undefined,
    }).download(url);
  };
}
