import { resourceUrlLifetimeSeconds } from "../constants.js";
import { buildCdnUrl, normalizeObjectPath } from "../lib/paths.js";
/**
 * Creates a short-lived Bunny token-authenticated resource URL.
 *
 * @param input - CDN origin, object key, token key, and optional Unix expiry.
 * @returns The CDN URL with URL-safe HMAC token and expiry query parameters.
 * @rejects When configuration, object-path validation, URL parsing, or signing fails.
 */
export async function signResourceUrl(input: {
  /** Signs `token_ignore_params=true` so query parameters added later keep the token valid. */
  ignoreParams?: boolean;
  /** Public Bunny CDN base URL. */
  cdnBaseUrl?: string;
  /** Optional Unix expiry timestamp in seconds. */
  expiresAt?: number;
  /** Zone-relative resource object key. */
  objectPath: string;
  /** Bunny CDN token-authentication key. */
  tokenKey?: string;
}): Promise<string> {
  const cdnBaseUrl = input.cdnBaseUrl?.trim();
  const tokenKey = input.tokenKey?.trim();
  if (!cdnBaseUrl) throw new Error("BUNNY_CDN_BASE_URL is required.");
  if (!tokenKey) throw new Error("BUNNY_CDN_TOKEN_KEY is required.");

  const expiresAt =
    input.expiresAt ??
    Math.floor(Date.now() / 1000) + resourceUrlLifetimeSeconds;
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    throw new Error("Resource URL expiry is invalid.");
  }

  const url = new URL(
    buildCdnUrl(cdnBaseUrl, normalizeObjectPath(input.objectPath)),
  );
  const signedParams = input.ignoreParams ? "token_ignore_params=true" : "";
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(tokenKey),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(
      `${decodeURIComponent(url.pathname)}${expiresAt}${signedParams}`,
    ),
  );
  const token = btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

  url.searchParams.set("token", `HS256-${token}`);
  url.searchParams.set("expires", String(expiresAt));
  if (input.ignoreParams) url.searchParams.set("token_ignore_params", "true");
  return url.toString();
}

/**
 * Creates a short-lived Bunny image URL that stays valid when Dynamic Image API
 * parameters such as `format`, `quality` and `width` are added after signing.
 *
 * @param input - CDN origin, object key, token key, and optional Unix expiry.
 * @returns The CDN URL with token, expiry, and `token_ignore_params` query parameters.
 * @rejects When configuration, object-path validation, URL parsing, or signing fails.
 */
export async function signImageUrl(
  input: Omit<Parameters<typeof signResourceUrl>[0], "ignoreParams">,
): Promise<string> {
  return await signResourceUrl({ ...input, ignoreParams: true });
}
