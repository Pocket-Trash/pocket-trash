import type { MakerLocation } from "@package/services";

/**
 * Formats a maker's public address on one line, with the country name in the given language.
 *
 * @param location - Maker location; a map pin carries only the city and country.
 * @param locale - Language for the country name.
 * @returns Street, city, region, postal code and country, skipping empty parts.
 */
export function formatMakerAddress(
  location: Partial<MakerLocation> & Pick<MakerLocation, "countryCode">,
  locale: string,
): string {
  const country =
    new Intl.DisplayNames([locale], { type: "region" }).of(
      location.countryCode,
    ) ?? location.countryCode;
  return [
    location.street,
    location.city,
    location.region,
    location.postalCode,
    country,
  ]
    .filter(Boolean)
    .join(", ");
}
