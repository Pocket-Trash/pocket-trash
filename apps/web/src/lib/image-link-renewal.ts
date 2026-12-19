/** Image links last 120 seconds; an image is renewed at most once in that time. */
const linkLifetimeMs = 120_000;

/** Links within this long of expiry count as expired. */
const clockMarginMs = 15_000;

/** Route IDs with an `add`, `edit` or `new` segment hold unsaved work. */
const editingRoute = /\/(add|edit|new)(\/|$)/u;

/** Router surface used to reload page data. */
export type ImageLinkRenewalRouter = {
  /**
   * Reloads the current page data, which signs fresh image links.
   *
   * @param options - Reload options.
   * @param options.sync - Wait for every loader instead of reloading stale data in the background.
   * @returns Completion after the reload.
   */
  invalidate(options: {
    /** Wait for every loader instead of reloading stale data in the background. */
    sync: boolean;
  }): Promise<unknown>;
  /** Current matched routes. */
  state: {
    /** Matched routes, root first. */
    matches: ReadonlyArray<{
      /** Route ID such as `/products/add`. */
      routeId: string;
    }>;
  };
};

/**
 * Renews expired image links by reloading page data when an image inside the
 * node fails. Failures that are not expired links, add and edit pages, and a
 * second failure of the same image within one link lifetime never reload, so
 * nothing loops.
 *
 * @param node - Element whose descendant images are watched.
 * @param router - Router that reloads page data.
 * @returns Cleanup that stops watching.
 */
export function attachImageLinkRenewal(
  node: HTMLElement,
  router: ImageLinkRenewalRouter,
) {
  const renewedAt = new Map<string, number>();
  let reloading = false;
  /**
   * Reloads page data once for a failed image whose link has expired.
   *
   * @param event - Load failure from a descendant element.
   */
  const renew = (event: Event) => {
    if (!(event.target instanceof HTMLImageElement)) return;
    let url: URL;
    try {
      url = new URL(event.target.currentSrc || event.target.src);
    } catch {
      return;
    }
    const expires = Number(url.searchParams.get("expires") ?? Number.NaN);
    const now = Date.now();
    // The margin covers a device clock running behind the CDN's clock.
    if (
      !url.searchParams.has("token") ||
      !(expires * 1000 - clockMarginMs <= now)
    )
      return;
    if (!navigator.onLine) return;
    if (router.state.matches.some(({ routeId }) => editingRoute.test(routeId)))
      return;
    if (now - (renewedAt.get(url.pathname) ?? -Infinity) < linkLifetimeMs)
      return;
    renewedAt.set(url.pathname, now);
    if (reloading) return;
    reloading = true;
    // `sync` settles only after fresh links arrive, so failures until then share one reload.
    void router.invalidate({ sync: true }).finally(() => {
      reloading = false;
    });
  };
  // Image errors do not bubble, so listen in the capture phase.
  node.addEventListener("error", renew, true);
  return () => node.removeEventListener("error", renew, true);
}
