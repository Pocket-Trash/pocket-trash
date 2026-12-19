import {
  DEFAULT_LOCALE,
  formatTranslation,
  type TranslationKey,
} from "@pocket-trash/localizations";

/**
 * Formats a translation in the default locale, the only locale agents get.
 *
 * @param key - Translation key.
 * @param values - Interpolation values.
 * @returns English text.
 */
export function t(
  key: TranslationKey,
  values: Record<string, string | number> = {},
) {
  return formatTranslation(key, values, DEFAULT_LOCALE);
}

/**
 * Joins Markdown blocks with blank lines.
 *
 * @param blocks - Blocks, with empty ones skipped.
 * @returns Markdown document ending in a newline.
 */
export function blocks(...blocks: (string | false | null | undefined)[]) {
  return `${blocks.filter(Boolean).join("\n\n")}\n`;
}
