import { z } from "zod";

/**
 * Maker address rules shared by the web app, the services and the seed.
 * Browser-safe: the only runtime import is `zod`.
 *
 * @packageDocumentation
 */

/**
 * The ISO 3166-1 alpha-2 codes of the 217 countries Nominatim knows, sorted.
 * Nominatim files territories such as Hong Kong and Puerto Rico under their
 * parent country, so a lookup with the territory's own code finds nothing;
 * admins pick the parent country instead. Source: Nominatim's
 * `settings/country_settings.yaml`.
 */
export const countryCodes = [
  "AD",
  "AE",
  "AF",
  "AG",
  "AI",
  "AL",
  "AM",
  "AO",
  "AR",
  "AT",
  "AU",
  "AZ",
  "BA",
  "BB",
  "BD",
  "BE",
  "BF",
  "BG",
  "BH",
  "BI",
  "BJ",
  "BM",
  "BN",
  "BO",
  "BR",
  "BS",
  "BT",
  "BW",
  "BY",
  "BZ",
  "CA",
  "CD",
  "CF",
  "CG",
  "CH",
  "CI",
  "CK",
  "CL",
  "CM",
  "CN",
  "CO",
  "CR",
  "CU",
  "CV",
  "CY",
  "CZ",
  "DE",
  "DJ",
  "DK",
  "DM",
  "DO",
  "DZ",
  "EC",
  "EE",
  "EG",
  "EH",
  "ER",
  "ES",
  "ET",
  "FI",
  "FJ",
  "FK",
  "FM",
  "FO",
  "FR",
  "GA",
  "GB",
  "GD",
  "GE",
  "GG",
  "GH",
  "GI",
  "GL",
  "GM",
  "GN",
  "GQ",
  "GR",
  "GS",
  "GT",
  "GW",
  "GY",
  "HN",
  "HR",
  "HT",
  "HU",
  "ID",
  "IE",
  "IL",
  "IM",
  "IN",
  "IO",
  "IQ",
  "IR",
  "IS",
  "IT",
  "JE",
  "JM",
  "JO",
  "JP",
  "KE",
  "KG",
  "KH",
  "KI",
  "KM",
  "KN",
  "KP",
  "KR",
  "KW",
  "KY",
  "KZ",
  "LA",
  "LB",
  "LC",
  "LI",
  "LK",
  "LR",
  "LS",
  "LT",
  "LU",
  "LV",
  "LY",
  "MA",
  "MC",
  "MD",
  "ME",
  "MG",
  "MH",
  "MK",
  "ML",
  "MM",
  "MN",
  "MR",
  "MS",
  "MT",
  "MU",
  "MV",
  "MW",
  "MX",
  "MY",
  "MZ",
  "NA",
  "NE",
  "NG",
  "NI",
  "NL",
  "NO",
  "NP",
  "NR",
  "NU",
  "NZ",
  "OM",
  "PA",
  "PE",
  "PG",
  "PH",
  "PK",
  "PL",
  "PN",
  "PS",
  "PT",
  "PW",
  "PY",
  "QA",
  "RO",
  "RS",
  "RU",
  "RW",
  "SA",
  "SB",
  "SC",
  "SD",
  "SE",
  "SG",
  "SH",
  "SI",
  "SK",
  "SL",
  "SM",
  "SN",
  "SO",
  "SR",
  "SS",
  "ST",
  "SV",
  "SY",
  "SZ",
  "TC",
  "TD",
  "TG",
  "TH",
  "TJ",
  "TK",
  "TL",
  "TM",
  "TN",
  "TO",
  "TR",
  "TT",
  "TV",
  "TW",
  "TZ",
  "UA",
  "UG",
  "US",
  "UY",
  "UZ",
  "VA",
  "VC",
  "VE",
  "VG",
  "VN",
  "VU",
  "WS",
  "YE",
  "ZA",
  "ZM",
  "ZW",
] as const;

/** One ISO 3166-1 alpha-2 country code. */
export type CountryCode = (typeof countryCodes)[number];

/** Public maker address fields an administrator enters; empty fields are `null`. */
export type MakerAddress = {
  /** Optional street address line. */
  street: string | null;
  /** City or town. */
  city: string | null;
  /** Province, state or region. */
  region: string | null;
  /** Postal code. */
  postalCode: string | null;
  /** ISO 3166-1 alpha-2 country code, set whenever any other field is set. */
  countryCode: string | null;
};

/** A maker's public address with its looked-up coordinates. */
export type MakerLocation = MakerAddress & {
  /** ISO 3166-1 alpha-2 country code. */
  countryCode: string;
  /** Latitude in degrees; public outputs round it to 2 decimals. */
  latitude: number;
  /** Longitude in degrees; public outputs round it to 2 decimals. */
  longitude: number;
};

/** Optional address text: trimmed, at most 200 characters, blank becomes `null`. */
const addressTextSchema = z
  .string()
  .trim()
  .max(200, "web.catalog.error.form")
  .transform((value) => value || null);

/**
 * Address fields of the maker form: trimmed text up to 200 characters and an
 * ISO country code, with blanks normalized to `null`. Pair them with
 * {@link isCompleteOrEmptyAddress} and {@link incompleteAddressIssue}.
 */
export const makerAddressFields = {
  city: addressTextSchema,
  countryCode: z
    .union([z.literal(""), z.enum(countryCodes)])
    .transform((value) => value || null),
  postalCode: addressTextSchema,
  region: addressTextSchema,
  street: addressTextSchema,
};

/** Error for an address without a country, or a country without a city or postal code. */
export const incompleteAddressIssue = {
  message: "web.admin.makers.locationIncomplete",
  path: ["countryCode"],
};

/**
 * Reports whether an address is entirely blank, or has a country with a city or postal code.
 *
 * @param address - Normalized address fields.
 * @returns Whether the database accepts the address.
 */
export function isCompleteOrEmptyAddress(address: MakerAddress): boolean {
  return address.countryCode
    ? Boolean(address.city || address.postalCode)
    : !(address.street || address.city || address.region || address.postalCode);
}

/**
 * Reports whether two addresses hold the same values.
 *
 * @param a - First address.
 * @param b - Second address.
 * @returns Whether every field matches.
 */
export function sameMakerAddress(a: MakerAddress, b: MakerAddress): boolean {
  return (
    a.street === b.street &&
    a.city === b.city &&
    a.region === b.region &&
    a.postalCode === b.postalCode &&
    a.countryCode === b.countryCode
  );
}

/**
 * Rounds a location's coordinates to 2 decimals (about 1 km) for public output.
 *
 * @param location - Stored maker location, or `null`.
 * @returns The location with rounded coordinates, or `null`.
 */
export function toPublicMakerLocation(
  location: MakerLocation | null,
): MakerLocation | null {
  return location
    ? {
        ...location,
        latitude: Math.round(location.latitude * 100) / 100,
        longitude: Math.round(location.longitude * 100) / 100,
      }
    : null;
}
