import { redirect } from "@tanstack/react-router";

/** Route match fields read to decide whether a page needs a full load. */
type FlaggedMatch = {
  /** Route options set with `staticData`. */
  staticData: {
    /** Whether the page shows a Clerk panel that keeps its load-time language. */
    reloadOnLocaleChange?: boolean;
  };
};

/**
 * Whether the account saved a new locale since this document loaded. Clerk's
 * composed panels read localization once per document, so they keep the old
 * language until the next full load.
 */
let localeChangedSinceLoad = false;

/** Records that the account saved a new locale since this document loaded. */
export function markLocaleChanged() {
  localeChangedSinceLoad = true;
}

/**
 * Checks whether the matched pages show a Clerk panel that needs a full load.
 *
 * @param matches - Active or upcoming route matches.
 * @returns Whether any match is flagged with `reloadOnLocaleChange`.
 */
export function showsClerkPanel(matches: readonly FlaggedMatch[]) {
  return matches.some((match) => match.staticData.reloadOnLocaleChange);
}

/**
 * Turns an in-app navigation to a Clerk panel page into a full document load
 * after a saved locale change, so the panel loads with the new language.
 *
 * @param options - The root route's beforeLoad context.
 * @param options.location - Upcoming location.
 * @param options.matches - Upcoming route matches.
 * @param options.preload - Whether the router is only preloading.
 * @throws {Redirect} A document-reloading redirect to the same location.
 */
export function reloadClerkPanelAfterLocaleChange({
  location,
  matches,
  preload,
}: {
  /** Upcoming location. */
  location: {
    /** Path, search, and hash of the upcoming location. */
    href: string;
  };
  /** Upcoming route matches. */
  matches: readonly FlaggedMatch[];
  /** Whether the router is only preloading. */
  preload: boolean;
}) {
  if (!preload && localeChangedSinceLoad && showsClerkPanel(matches))
    // Without the hash: the browser treats a same-URL hash change as an in-page jump.
    throw redirect({ href: location.href.split("#")[0], reloadDocument: true });
}
