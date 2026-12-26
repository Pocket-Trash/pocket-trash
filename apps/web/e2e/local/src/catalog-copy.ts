import {
  formatTranslation,
  type TranslationKey,
} from "@pocket-trash/localizations";

/**
 * Returns the copy used by the local regressions: fixed pagination strings,
 * then the English catalog.
 *
 * @returns A deterministic formatter that needs no application credentials.
 */
export function useCatalogCopy() {
  return (key: string, values: Readonly<Record<string, unknown>> = {}) => {
    if (key === "web.search.pagination.firstPage") return "First page";
    if (key === "web.search.pagination.lastPage") return "Last page";
    if (key === "web.search.pagination.goToPage") {
      return `Go to page ${String(values.page)}`;
    }
    if (key === "web.search.pagination.previousPage") return "Previous page";
    if (key === "web.search.pagination.nextPage") return "Next page";
    if (key === "web.search.pagination.pageStatus") {
      return `Page ${String(values.page)} of ${String(values.pageCount)}`;
    }
    if (key === "web.collections.gallery.previousPage") return "Previous page";
    if (key === "web.collections.gallery.nextPage") return "Next page";
    if (key === "web.collections.gallery.pageStatus") {
      return `Page ${String(values.page)} of ${String(values.pageCount)}`;
    }
    return formatTranslation(key as TranslationKey, values, "en-US");
  };
}

/**
 * Returns the type's name; the harness has no actuator types to relabel.
 *
 * @param _t - Catalog formatter.
 * @param _slug - Product type slug.
 * @param fallback - The type's name.
 * @returns The name.
 */
export function catalogProductTypeLabel(
  _t: ReturnType<typeof useCatalogCopy>,
  _slug: string | null | undefined,
  fallback: string,
) {
  return fallback;
}
