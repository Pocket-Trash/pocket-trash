// The full metadata checks each country's number patterns, not just lengths.
import {
  isSupportedCountry,
  parsePhoneNumberFromString,
} from "libphonenumber-js/max";

/** A maker's phone number, stored as E.164 and shown in international format. */
export type MakerPhone = {
  /** International format, such as "+1 604 555 0142". */
  display: string;
  /** E.164 form for `tel:` links, such as "+16045550142". */
  e164: string;
};

/**
 * Reads a phone number as an admin typed it and returns its E.164 form.
 *
 * @param text - The number in any common format.
 * @param countryCode - The maker's address country, used when the number has
 * no `+` country code.
 * @returns The number in E.164 form.
 * @throws {Error} `web.admin.makers.phoneNeedsCountry` when neither the number
 * nor the maker has a country, or `web.admin.makers.phoneInvalid` when the
 * number isn't valid or has an extension.
 */
export function parseMakerPhone(
  text: string,
  countryCode: string | null,
): string {
  const country =
    countryCode && isSupportedCountry(countryCode) ? countryCode : undefined;
  if (!country && !text.trim().startsWith("+"))
    throw new Error("web.admin.makers.phoneNeedsCountry");
  const phone = parsePhoneNumberFromString(text, country);
  // E.164 has no extension, so storing one would drop it without a word.
  if (!phone?.isValid() || phone.ext)
    throw new Error("web.admin.makers.phoneInvalid");
  return phone.number;
}

/**
 * Formats a stored number for display.
 *
 * @param e164 - Stored number, or null.
 * @returns The number in both forms, or null.
 */
export function toMakerPhone(e164: string | null): MakerPhone | null {
  if (!e164) return null;
  return {
    display: parsePhoneNumberFromString(e164)?.formatInternational() ?? e164,
    e164,
  };
}
