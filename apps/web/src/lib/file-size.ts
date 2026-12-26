/**
 * Formats a byte count with an appropriate localized unit.
 *
 * @param bytes - File size in bytes.
 * @param locale - Locale used for formatting.
 * @returns The localized file size.
 */
export function formatFileSize(bytes: number, locale: string) {
  const units = ["byte", "kilobyte", "megabyte"] as const;
  const exponent = Math.min(
    Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)),
    units.length - 1,
  );
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: exponent === 0 ? 0 : 1,
    style: "unit",
    unit: units[exponent],
    unitDisplay: "short",
  }).format(bytes / 1024 ** exponent);
}
