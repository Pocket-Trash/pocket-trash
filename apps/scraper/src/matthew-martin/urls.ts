/** First-party storefront hosts permitted by the reviewed source inventory. */
const makerHosts = new Set([
  "matthewmartinmakes.com",
  "www.matthewmartinmakes.com",
  "mcmpens.com",
  "www.mcmpens.com",
]);
/** Public image hosts used by the Squarespace storefront. */
const imageHosts = new Set([
  "images.squarespace-cdn.com",
  "static1.squarespace.com",
  "static.squarespace.com",
]);

/** Restricts source requests to public maker HTML and reviewed Wayback captures.
 * @param value - Absolute candidate URL.
 * @returns Whether the URL stays within the reviewed public-source boundary.
 */
export function isMatthewSourceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port
    )
      return false;
    if (url.hostname === "web.archive.org") {
      const original = url.pathname.match(
        /^\/web\/[^/]+\/(https?:\/\/.+)$/u,
      )?.[1];
      return (
        url.pathname === "/robots.txt" ||
        Boolean(original && isMatthewSourceUrl(original + url.search))
      );
    }
    if (!makerHosts.has(url.hostname)) return false;
    const path = decodeURIComponent(url.pathname).replace(/\/+/gu, "/");
    if (/^\/api(?:\/|$)/iu.test(path)) return false;
    return ![...url.searchParams].some(
      ([key, item]) => key.toLowerCase() === "format" && /json/iu.test(item),
    );
  } catch {
    return false;
  }
}

/** Restricts discovered images to public storefront or Squarespace image URLs.
 * @param value - Absolute image source URL.
 * @returns Whether the supported image transport can fetch it safely.
 */
export function isMatthewImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (
      url.hostname === "web.archive.org" &&
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.port
    ) {
      const original = url.pathname.match(
        /^\/web\/[^/]+\/(https?:\/\/.+)$/u,
      )?.[1];
      return (
        url.pathname === "/robots.txt" ||
        Boolean(original && isMatthewImageUrl(original + url.search))
      );
    }
    return (
      !url.username &&
      !url.password &&
      !url.port &&
      ["http:", "https:"].includes(url.protocol) &&
      (imageHosts.has(url.hostname) || isMatthewSourceUrl(value))
    );
  } catch {
    return false;
  }
}

/** Resolves the original public maker URL behind a reviewed archive capture.
 * @param value - Final validated source URL.
 * @returns Original maker URL, or the unchanged live URL.
 */
export function matthewOriginalUrl(value: string): string {
  const url = new URL(value);
  const original =
    url.hostname === "web.archive.org"
      ? url.pathname.match(/^\/web\/[^/]+\/(https?:\/\/.+)$/u)?.[1]
      : undefined;
  return original ? new URL(original + url.search).href : url.href;
}
