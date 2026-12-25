/**
 * Gives the local regressions a fixed English locale without the settings
 * store, which needs the app's server functions.
 *
 * @returns The active locale.
 */
export function useLocale() {
  return { locale: "en-US" } as const;
}
