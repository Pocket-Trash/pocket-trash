import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { eq, inArray, type SQL, sql } from "drizzle-orm";
import {
  createUploadStorage,
  type UploadStorage,
  type UploadTarget,
} from "../../storage/src/index.js";
import { createDb } from "../src/client.js";
import { createDatabaseEnv } from "../src/env.schema.js";
import {
  color,
  colorEffect,
  finish,
  finishOption,
  finishOptionColor,
  finishOptionFinish,
  maker,
  makerImage,
  makerLink,
  type makerLinkKindValues,
  material,
  materialSpecific,
  pattern,
  product,
  productDetailPen,
  productDetailRefill,
  productDetailSlider,
  productDetailSliderInsert,
  productDetailSliderPlate,
  productDetailSpinner,
  productDetailSpinnerButton,
  productImage,
  productLink,
  productMaterial,
  productMaterialComponent,
  productType,
  type SliderMagnetConfigurationValue,
  sliderMagnetPreset,
  user,
  userNotification,
  userSettings,
} from "../src/schema/index.js";
import { machinedpensMakers } from "./seed-data/machinedpens-makers.js";
import { makerProfiles } from "./seed-data/maker-profiles.js";

/**
 * Users required in shared non-production databases.
 *
 * @internal
 */
export const seedUsers = [
  { clerkId: "user_3FrjTtIKHL0ptK6jeljcf5kCM7J", username: "royanger" },
  { clerkId: "user_3JgqrEzHG8RsUFhfmm227e96VCq", username: "someadmin" },
  { clerkId: "user_3JRUuhMIDwBBiLyc4smN8pAtGS9", username: "ranger" },
  { clerkId: "user_3GacmU93tlb9EiT1wQCXRefMJi1", username: "bvg001" },
  { clerkId: "user_3FxAxWTSZhoYlM2C3Jlpk5kGvUA", username: "bvgdigi" },
  { clerkId: "user_3FtlpxLoJA3znNat7qXDb0RHcgm", username: "bvgdigital" },
] as const;

/** Clerk user that owns the shared KAP catalog seed. */
export const seedOwnerClerkId = "user_3FrjTtIKHL0ptK6jeljcf5kCM7J";

/** Clerk user that owns deterministic development and preview slider fixtures. */
export const sliderFixtureOwnerClerkId = "user_3JRUuhMIDwBBiLyc4smN8pAtGS9";

/**
 * Returns an existing single-material assignment or creates it.
 *
 * @param db - Database receiving the seed assignment.
 * @param input - Product and canonical material pair.
 * @returns Stable product material assignment identifier.
 * @rejects When the assignment cannot be loaded or created.
 */
async function ensureSingleMaterialAssignment(
  db: ReturnType<typeof createDb>,
  input: {
    /** General material identifier. */
    materialId: number;
    /** Optional alloy or grade identifier. */
    materialSpecificId: number | null;
    /** Product receiving the assignment. */
    productId: number;
  },
): Promise<number> {
  const rows = await db
    .select({
      assignmentId: productMaterial.id,
      materialId: productMaterialComponent.materialId,
      materialSpecificId: productMaterialComponent.materialSpecificId,
    })
    .from(productMaterial)
    .innerJoin(
      productMaterialComponent,
      eq(productMaterialComponent.productMaterialId, productMaterial.id),
    )
    .where(eq(productMaterial.productId, input.productId));
  const componentsByAssignment = new Map<
    number,
    {
      /** General material identifier. */
      materialId: number;
      /** Optional alloy or grade identifier. */
      materialSpecificId: number | null;
    }[]
  >();
  for (const row of rows) {
    const components = componentsByAssignment.get(row.assignmentId) ?? [];
    components.push({
      materialId: row.materialId,
      materialSpecificId: row.materialSpecificId,
    });
    componentsByAssignment.set(row.assignmentId, components);
  }
  const existing = [...componentsByAssignment].find(
    ([, components]) =>
      components.length === 1 &&
      components[0]?.materialId === input.materialId &&
      components[0].materialSpecificId === input.materialSpecificId,
  );
  if (existing) return existing[0];

  const [assignment] = await db
    .insert(productMaterial)
    .values({ productId: input.productId })
    .returning({ id: productMaterial.id });
  if (!assignment) throw new Error("Failed to seed product material.");
  await db.insert(productMaterialComponent).values({
    materialId: input.materialId,
    materialSpecificId: input.materialSpecificId,
    productMaterialId: assignment.id,
  });
  return assignment.id;
}

/**
 * Non-default preferences required by seeded users.
 *
 * @internal
 */
export const seedUserSettings = [
  {
    clerkId: "user_3FrjTtIKHL0ptK6jeljcf5kCM7J",
    values: {
      currencyCode: "CAD" as const,
      measurementSystem: "metric" as const,
    },
  },
  {
    clerkId: "user_3JRUuhMIDwBBiLyc4smN8pAtGS9",
    values: { measurementSystem: "imperial" as const },
  },
] as const;

/** Approved placeholder metadata for product types without category art. */
const productTypeImagePlaceholder = {
  imageAlt: "No image set",
  imageUrl: "https://cdn.pocket-trash.app/assets/static/no-image.png",
} as const;

/** Canonical product types inserted by the catalog seed. */
export const seedProductTypes = [
  { isPartOrAccessory: false, name: "Pen", slug: "pen" },
  { isPartOrAccessory: true, name: "Pen Actuator", slug: "pen-actuator" },
  { isPartOrAccessory: true, name: "Pen Clip", slug: "pen-clip" },
  { isPartOrAccessory: true, name: "Pen Mechanism", slug: "pen-mechanism" },
  { isPartOrAccessory: true, name: "Pen Tip", slug: "pen-tip" },
  { isPartOrAccessory: true, name: "Pen Top Cap", slug: "pen-top-cap" },
  { isPartOrAccessory: true, name: "Refill", slug: "refill" },
  { isPartOrAccessory: false, name: "Spinner", slug: "spinner" },
  {
    isPartOrAccessory: true,
    name: "Spinner Button",
    slug: "spinner-button",
  },
  { isPartOrAccessory: false, name: "Slider", slug: "slider" },
  { isPartOrAccessory: true, name: "Slider Plate", slug: "slider-plate" },
  { isPartOrAccessory: true, name: "Slider Insert", slug: "slider-insert" },
  { isPartOrAccessory: false, name: "Fountain Pen", slug: "fountain-pen" },
].map((value) => ({ ...productTypeImagePlaceholder, ...value }));

/** A seed maker's public location; the seed never looks addresses up, so it carries coordinates. */
export type SeedMakerLocation = {
  /** City or town. */
  city: string;
  /** ISO 3166-1 alpha-2 country code. */
  countryCode: string;
  /** Latitude in degrees, rounded to 2 decimals. */
  latitude: number;
  /** Longitude in degrees, rounded to 2 decimals. */
  longitude: number;
  /** Province, state or region. */
  region: string | null;
};

/** One maker the seed inserts, updates or locates. */
export type SeedMaker = {
  /** Earlier slugs of the same maker, matched after the slug. */
  aliases?: readonly string[];
  /** Public location, written only to makers that have none. */
  location?: SeedMakerLocation;
  /** Display name. */
  name: string;
  /** Website. */
  rootUrl: string | null;
  /** Stable slug. */
  slug: string;
};

/**
 * Canonical makers inserted or updated by the catalog seed. Locations come
 * from machinedpens.github.io (ENG-804); makers with no published location get none.
 *
 * @internal
 */
export const seedMakers = [
  {
    location: {
      city: "Vancouver",
      countryCode: "CA",
      latitude: 49.26,
      longitude: -123.11,
      region: "British Columbia",
    },
    name: "Autmog",
    rootUrl: "https://www.autmog.com",
    slug: "autmog",
  },
  {
    // Not a real maker, so it gets a fictional city.
    location: {
      city: "Fixture Falls",
      countryCode: "CA",
      latitude: 44.23,
      longitude: -76.49,
      region: "Ontario",
    },
    name: "Pocket Trash Fixtures",
    rootUrl: "https://pocket-trash.app",
    slug: "pocket-trash-fixtures",
  },
  {
    location: {
      city: "Los Angeles",
      countryCode: "US",
      latitude: 34.05,
      longitude: -118.24,
      region: "California",
    },
    name: "Inventery",
    rootUrl: "https://www.inventery.co",
    slug: "inventery",
  },
  { name: "KAP EDC", rootUrl: "https://www.kapedc.com", slug: "kap-edc" },
  { name: "Clean EDC", rootUrl: "https://cleanedc.com", slug: "clean-edc" },
  {
    // Renamed from "Magnus Fidgets" (N10); the alias renames the stored row.
    aliases: ["magnus-fidgets"],
    location: {
      city: "Mount Maunganui",
      countryCode: "NZ",
      latitude: -37.64,
      longitude: 176.18,
      region: "Bay of Plenty",
    },
    name: "Magnus",
    rootUrl: "https://magnusfidgets.com",
    slug: "magnus",
  },
  {
    location: {
      city: "Charlotte",
      countryCode: "US",
      latitude: 35.23,
      longitude: -80.84,
      region: "North Carolina",
    },
    name: "Novel Carry",
    rootUrl: "https://novelcarry.com",
    slug: "novel-carry",
  },
  { name: "FidgetBoy", rootUrl: "https://fidgetboy.com", slug: "fidgetboy" },
  {
    name: "Full Throttle Originals",
    rootUrl: "https://fullthrottleoriginals.com",
    slug: "full-throttle-originals",
  },
] as const satisfies readonly SeedMaker[];

/**
 * Canonical materials inserted by the catalog seed.
 *
 * @internal
 */
export const seedMaterials = [
  { name: "Aluminum", slug: "aluminum" },
  { name: "Brass", slug: "brass" },
  { name: "Bronze", slug: "bronze" },
  { name: "Copper", slug: "copper" },
  { name: "Cupronickel", slug: "cupronickel" },
  { name: "Damascus Steel", slug: "damascus-steel" },
  { name: "Mokume", slug: "mokume" },
  { name: "Mokuti", slug: "mokuti" },
  { name: "Stainless Steel", slug: "stainless-steel" },
  { name: "Superconductor", slug: "superconductor" },
  { name: "Titanium", slug: "titanium" },
  { name: "Tungsten", slug: "tungsten" },
  { name: "Ultem", slug: "ultem" },
  { name: "Zirconium", slug: "zirconium" },
  { name: "ZircuTi", slug: "zircuti" },
] as const;

/** Maps reviewed KAP material labels to catalog slugs. */
const materialTerms: Readonly<
  Record<
    string,
    {
      /** General material slug. */
      materialSlug: string;
      /** Optional canonical alloy or grade slug. */
      specificSlug: string | null;
    }
  >
> = {
  "Aluminum / 7075 Al": { materialSlug: "aluminum", specificSlug: null },
  Brass: { materialSlug: "brass", specificSlug: null },
  Bronze: { materialSlug: "bronze", specificSlug: null },
  Copper: { materialSlug: "copper", specificSlug: null },
  Cupronickel: { materialSlug: "cupronickel", specificSlug: null },
  "Damascus (Dama / BT Dama)": {
    materialSlug: "damascus-steel",
    specificSlug: null,
  },
  "M390 steel": { materialSlug: "stainless-steel", specificSlug: "m390-steel" },
  Mokume: { materialSlug: "mokume", specificSlug: null },
  Mokuti: { materialSlug: "mokuti", specificSlug: null },
  "Stainless steel (SS / 304SS)": {
    materialSlug: "stainless-steel",
    specificSlug: null,
  },
  "Superconductor (SC)": { materialSlug: "superconductor", specificSlug: null },
  "Titanium (Ti / crystallized Ti)": {
    materialSlug: "titanium",
    specificSlug: null,
  },
  "Tungsten (W)": { materialSlug: "tungsten", specificSlug: null },
  "Ultem / PEI": { materialSlug: "ultem", specificSlug: null },
  "Zirconium (Zirc)": { materialSlug: "zirconium", specificSlug: null },
  ZircuTi: { materialSlug: "zircuti", specificSlug: null },
};

/**
 * Canonical finishes inserted by the catalog seed.
 *
 * @internal
 */
export const seedFinishes = [
  { name: "Anodized", slug: "anodized" },
  { name: "Cerakoted", slug: "cerakoted" },
  { name: "Polished", slug: "polished" },
  { name: "Machine finished", slug: "machine-finished" },
  { name: "Blackened", slug: "blackened" },
  { name: "Satin", slug: "satin" },
  { name: "Tumbled", slug: "tumbled" },
  { name: "Blasted", slug: "blasted" },
] as const;

/**
 * Canonical colors inserted by the catalog seed.
 *
 * @internal
 */
export const seedColors = [
  { hex: "#000000", name: "Black", slug: "black" },
  { hex: "#FFFFFF", name: "White", slug: "white" },
  { hex: "#808080", name: "Grey", slug: "grey" },
  { hex: "#C0C0C0", name: "Silver", slug: "silver" },
  { hex: "#DC2626", name: "Red", slug: "red" },
  { hex: "#F97316", name: "Orange", slug: "orange" },
  { hex: "#EAB308", name: "Yellow", slug: "yellow" },
  { hex: "#16A34A", name: "Green", slug: "green" },
  { hex: "#2563EB", name: "Blue", slug: "blue" },
  { hex: "#9333EA", name: "Purple", slug: "purple" },
  { hex: "#EC4899", name: "Pink", slug: "pink" },
  { hex: "#92400E", name: "Brown", slug: "brown" },
  { hex: "#CD7F32", name: "Bronze", slug: "bronze" },
  { hex: "#D4AF37", name: "Gold", slug: "gold" },
  { hex: "#0D9488", name: "Teal", slug: "teal" },
  { hex: "#06B6D4", name: "Cyan", slug: "cyan" },
] as const;

/**
 * Canonical color effects inserted by the catalog seed.
 *
 * @internal
 */
export const seedColorEffects = [
  { name: "Solid", slug: "solid" },
  { name: "Fade", slug: "fade" },
] as const;

/** Canonical patterns required by deterministic slider discovery fixtures. */
export const seedPatterns = [
  { name: "Machined Grid", slug: "machined-grid" },
  { name: "Ripple", slug: "ripple" },
] as const;

/** One deterministic generated image attached to a fixture product. */
export type SliderFixtureImage = {
  /** Stable image identity used to derive bytes and an object path. */
  key: string;
};

/** One catalog product in the deterministic development slider fixture. */
export type SliderFixtureProduct = {
  /** Exact included insert product slug for a slider. */
  includedInsertSlug: string | null;
  /** Deterministic generated gallery images. */
  images: SliderFixtureImage[];
  /** Exact included plate product slug for a slider. */
  includedPlateSlug: string | null;
  /** Whether a slider uses inserts. */
  usesInserts: boolean | null;
  /** Slider-owned physical layout, or null when an exact insert owns it. */
  magnetLayout: "2x2" | "2x3" | "2x4" | null;
  /** Catalog maker display name. */
  maker: "FidgetBoy" | "Magnus" | "Novel Carry";
  /** Catalog product display name. */
  name: string;
  /** Optional appearance-pattern slug. */
  pattern: "machined-grid" | "ripple" | null;
  /** Stable product slug. */
  slug: string;
  /** Catalog product subtype. */
  type: "slider" | "slider-insert" | "slider-plate";
  /** Stable meaningful-update timestamp. */
  updatedAt: string;
};

/** Deterministic slider catalog fixture applied to development and preview. */
export type SliderFixtureCatalog = {
  /** Fixture products in stable insertion order. */
  products: SliderFixtureProduct[];
};

/** Maker definitions used to generate the compact slider fixture. */
const sliderFixtureMakers = [
  { name: "Magnus" as const, slug: "magnus" },
  { name: "Novel Carry" as const, slug: "novel-carry" },
  { name: "FidgetBoy" as const, slug: "fidgetboy" },
];

/** Canonical reusable 2×4 magnet configurations. */
export const seedSliderMagnetPresets: Array<{
  /** Complete 2×4 configuration snapshot. */
  configuration: SliderMagnetConfigurationValue;
  /** Preset display name. */
  name: string;
  /** Case-insensitive uniqueness key. */
  normalizedName: string;
}> = [
  {
    configuration: {
      sideA: ["N48", "N52", "N52", "N48", "N48", "N52", "N52", "N48"],
      sideB: null,
    },
    name: "Hybrid",
    normalizedName: "hybrid",
  },
  {
    configuration: {
      sideA: Array.from({ length: 8 }, () => "N52" as const),
      sideB: null,
    },
    name: "Strong",
    normalizedName: "strong",
  },
  {
    configuration: {
      sideA: ["N52", "N35", "N35", "N52", "N52", "N35", "N35", "N52"],
      sideB: null,
    },
    name: "Medium Hybrid",
    normalizedName: "mediumhybrid",
  },
  {
    configuration: {
      sideA: ["N52", "N35", "N35", "N52", "N52", "N35", "N35", "N52"],
      sideB: ["N42", "N35", "N35", "N42", "N42", "N35", "N35", "N42"],
    },
    name: "Weak",
    normalizedName: "weak",
  },
  {
    configuration: {
      sideA: ["N42", "N35", "N35", "N42", "N42", "N35", "N35", "N42"],
      sideB: null,
    },
    name: "Weakest",
    normalizedName: "weakest",
  },
];

/** Deterministic product records used in development and preview databases. */
export const sliderFixtureCatalog: SliderFixtureCatalog = {
  products: [
    ...sliderFixtureMakers.flatMap((fixtureMaker, makerIndex) =>
      Array.from({ length: 7 }, (_, productIndex): SliderFixtureProduct => {
        const ordinal = makerIndex * 7 + productIndex + 1;
        const slug = `${fixtureMaker.slug}-demo-slider-${String(productIndex + 1).padStart(2, "0")}`;
        const bodyHosted = productIndex % 2 === 0;
        const exactInsert = !bodyHosted && productIndex % 3 !== 0;
        return {
          includedInsertSlug: exactInsert
            ? `${fixtureMaker.slug}-demo-insert`
            : null,
          images: [
            { key: `${slug}-primary` },
            ...(ordinal === 21 ? [{ key: `${slug}-gallery` }] : []),
          ],
          includedPlateSlug:
            ordinal === 21 ? null : `${fixtureMaker.slug}-demo-plate`,
          magnetLayout: exactInsert
            ? null
            : productIndex === 0
              ? "2x2"
              : productIndex === 2
                ? "2x3"
                : "2x4",
          usesInserts: !bodyHosted,
          maker: fixtureMaker.name,
          name: `${fixtureMaker.name} Demo Slider ${String(productIndex + 1).padStart(2, "0")}`,
          pattern:
            productIndex % 3 === 0
              ? "machined-grid"
              : productIndex % 3 === 1
                ? "ripple"
                : null,
          slug,
          type: "slider" as const,
          updatedAt: new Date(Date.UTC(2026, 7, 1 + ordinal, 12)).toISOString(),
        };
      }),
    ),
    ...sliderFixtureMakers.map((fixtureMaker, index): SliderFixtureProduct => {
      const slug = `${fixtureMaker.slug}-demo-plate`;
      return {
        includedInsertSlug: null,
        images: [
          { key: `${slug}-primary` },
          ...(index === sliderFixtureMakers.length - 1
            ? [{ key: `${slug}-gallery` }]
            : []),
        ],
        includedPlateSlug: null,
        magnetLayout: null,
        usesInserts: null,
        maker: fixtureMaker.name,
        name: `${fixtureMaker.name} Demo Plate`,
        pattern: index === 0 ? "machined-grid" : null,
        slug,
        type: "slider-plate" as const,
        updatedAt: new Date(Date.UTC(2026, 8, 1 + index, 12)).toISOString(),
      };
    }),
    ...sliderFixtureMakers.map((fixtureMaker, index): SliderFixtureProduct => {
      const slug = `${fixtureMaker.slug}-demo-insert`;
      return {
        includedInsertSlug: null,
        images: [
          { key: `${slug}-primary` },
          ...(index === sliderFixtureMakers.length - 1
            ? [{ key: `${slug}-gallery` }]
            : []),
        ],
        includedPlateSlug: null,
        magnetLayout: null,
        usesInserts: null,
        maker: fixtureMaker.name,
        name: `${fixtureMaker.name} Demo Insert`,
        pattern: null,
        slug,
        type: "slider-insert" as const,
        updatedAt: new Date(Date.UTC(2026, 9, 1 + index, 12)).toISOString(),
      };
    }),
  ],
};

/** A maker's approved phone, links and logos (ENG-823). */
export type SeedMakerProfile = {
  /** Links in display order, after the main website. */
  links: Array<{
    /** Which site the link points to. */
    kind: (typeof makerLinkKindValues)[number];
    /** Optional link name. */
    label: string | null;
    /** Full https address. */
    url: string;
  }>;
  /** Cached logos; a maker with one shows it in both themes. */
  logo?: {
    /** Logo for the dark theme. */
    dark?: SeedMakerLogo;
    /** Logo for the light theme. */
    light: SeedMakerLogo;
  };
  /** Phone in E.164. */
  phone?: string;
  /** Slug of a maker in `seedMakers` or `machinedpensMakers`. */
  slug: string;
};

/** One cached maker logo and its pixel size. */
type SeedMakerLogo = KapedcSeedImage & {
  /** Pixel height. */
  height: number;
  /** Pixel width. */
  width: number;
};

/** One cached KAP image. */
type KapedcSeedImage = {
  /** Bunny object path holding the reviewed import. */
  cacheObjectPath: string;
  /** Validated image media type. */
  contentType: "image/jpeg" | "image/png" | "image/webp";
  /** Original image file name. */
  fileName: string;
  /** Expected image SHA-256 digest. */
  sha256: string;
  /** Expected image size in bytes. */
  size: number;
};

/** One reviewed KAP product and its cached image gallery. */
type KapedcSeedProduct = {
  /** Product description from the reviewed source snapshot. */
  description: string;
  /** Cached images in source order. */
  images: KapedcSeedImage[];
  /** Reviewed material labels for the product. */
  materialTerms: string[];
  /** Display name from the source catalog. */
  name: string;
  /** Stable product slug. */
  slug: string;
  /** Original KAP product page URL. */
  sourceUrl: string;
  /** Catalog subtype represented by the product. */
  type: "spinner" | "spinner-button";
};

/** Reviewed KAP catalog snapshot stored with the seed. */
type KapedcSeedSnapshot = {
  /** Time the source catalog was imported. */
  importedAt: string;
  /** Reviewed products included in the snapshot. */
  products: KapedcSeedProduct[];
};

/** Bunny settings needed to copy seed images. */
type SeedBunnyConfig = {
  /** Bunny storage access key. */
  accessKey: string;
  /** Public CDN base URL. */
  cdnBaseUrl: string;
  /** Bunny storage API endpoint. */
  endpoint: string;
  /** Environment-specific image object prefix. */
  imageFolderPrefix: string;
  /** Environment-specific resource object prefix. */
  resourceFolderPrefix: string;
  /** Bunny storage zone name. */
  zoneName: string;
};

/** Maximum Bunny attempts for one idempotent seed request. */
const bunnySeedMaxAttempts = 4;

/** Initial delay before retrying a transient Bunny seed request. */
const bunnySeedBackoffMs = 100;

/** HTTP statuses that indicate a bounded Bunny seed retry may succeed. */
const retryableBunnySeedStatuses = new Set([408, 429, 500, 502, 503, 504]);

/** Fetch cause codes that identify a transient network failure. */
const retryableBunnySeedErrorCodes = new Set([
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ETIMEDOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET",
]);

/** Identifies a Bunny response that is safe for the seed to retry. */
class TransientBunnySeedError extends Error {}

/**
 * Consumes one Bunny seed response within its retry attempt.
 *
 * @template T - Consumed response type.
 */
type BunnySeedResponseConsumer<T> = {
  /**
   * Consumes a Bunny response.
   *
   * @param response - Bunny response to consume.
   * @returns Consumed response value.
   * @rejects When reading or transforming the response fails.
   */
  (response: Response): Promise<T>;
};

/** Seed product paired with its database identifier. */
type SeededKapedcProduct = {
  /** Reviewed product data. */
  product: KapedcSeedProduct;
  /** Persisted product identifier. */
  productId: number;
};

/**
 * Normalizes an optional seed URL for stable comparisons and storage.
 *
 * @param url - URL to trim and remove trailing slashes from.
 * @returns The normalized URL, or `null` when the input is absent or blank.
 * @internal
 */
export function normalizeSeedUrl(url: string | null): string | null {
  return url?.trim().replace(/\/+$/, "") || null;
}

/**
 * Normalizes a website for matching: no scheme, `www.`, case or trailing slash.
 *
 * @param url - Website URL.
 * @returns The comparable host and path, or `null` when blank.
 * @internal
 */
export function normalizeSeedWebsite(url: string | null): string | null {
  return (
    normalizeSeedUrl(url)
      ?.toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "") || null
  );
}

/**
 * Finds the stored maker a seed maker refers to, by slug, then alias, then
 * case-insensitive name, then normalized website.
 *
 * @template T - Stored maker row.
 * @param rows - Stored makers.
 * @param seed - Seed maker keys.
 * @returns The matching row, `null` when no key matches, or `"conflict"` when keys match different rows.
 * @internal
 */
export function matchSeedMaker<
  T extends Pick<typeof maker.$inferSelect, "id" | "name" | "rootUrl" | "slug">,
>(rows: readonly T[], seed: SeedMaker): T | null | "conflict" {
  const website = normalizeSeedWebsite(seed.rootUrl);
  const matches = [
    rows.find(({ slug }) => slug === seed.slug),
    rows.find(({ slug }) => seed.aliases?.includes(slug)),
    rows.find(({ name }) => name.toLowerCase() === seed.name.toLowerCase()),
    website
      ? rows.find(({ rootUrl }) => normalizeSeedWebsite(rootUrl) === website)
      : undefined,
  ].filter((row): row is T => row !== undefined);
  const [first] = matches;
  if (!first) return null;
  return matches.every(({ id }) => id === first.id) ? first : "conflict";
}

/**
 * Finds a seed maker's stored row by the keys the catalog seed matches on, so
 * later seed steps still find a maker whose name an admin changed.
 *
 * @param db - Database client.
 * @param slug - Slug of a maker in `seedMakers`.
 * @returns The stored maker ID.
 * @rejects When the maker is not stored or its keys match different makers.
 * @internal
 */
export async function findSeedMakerId(
  db: ReturnType<typeof createDb>,
  slug: string,
): Promise<number> {
  const seed: SeedMaker | undefined = seedMakers.find(
    (value) => value.slug === slug,
  );
  if (!seed) throw new Error(`Seed maker ${slug} is not defined.`);
  const rows = await db
    .select({
      id: maker.id,
      name: maker.name,
      rootUrl: maker.rootUrl,
      slug: maker.slug,
    })
    .from(maker);
  const match = matchSeedMaker(rows, seed);
  if (!match || match === "conflict")
    throw new Error(`${seed.name} maker is missing after seeding.`);
  return match.id;
}

/**
 * Builds the location columns of a new seed maker.
 *
 * @param location - Seed location.
 * @returns Column values for an insert.
 * @internal
 */
export function seedLocationColumns(location: SeedMakerLocation) {
  return {
    addressCity: location.city,
    addressCountryCode: location.countryCode,
    addressPostalCode: null,
    addressRegion: location.region,
    addressStreet: null,
    latitude: location.latitude,
    longitude: location.longitude,
  };
}

/**
 * Builds an update that writes every location column together, only on a
 * maker with no stored address, so reruns keep an admin's location.
 *
 * @param location - Seed location.
 * @returns Column expressions for an update.
 * @internal
 */
export function seedLocationUpdate(location: SeedMakerLocation) {
  return Object.fromEntries(
    Object.entries(seedLocationColumns(location)).map(([column, value]) => [
      column,
      // Every SET expression reads the row as it was before the update.
      sql`case when ${maker.addressCountryCode} is null then ${value} else ${maker[column as keyof ReturnType<typeof seedLocationColumns>]} end`,
    ]),
  ) as Record<keyof ReturnType<typeof seedLocationColumns>, SQL>;
}

/**
 * Normalizes and validates a required HTTPS seed image URL.
 *
 * @param url - Reviewed image URL.
 * @returns Normalized HTTPS URL.
 * @throws When the URL is blank, malformed, or not HTTPS.
 * @internal
 */
export function normalizeSeedImageUrl(url: string): string {
  const normalized = normalizeSeedUrl(url);
  if (!normalized) throw new Error("Product type image URL is required.");
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch (error) {
    throw new Error("Product type image URL must be a valid HTTPS URL.", {
      cause: error,
    });
  }
  if (parsed.protocol !== "https:")
    throw new Error("Product type image URL must use HTTPS.");
  return normalized;
}

/**
 * Resolves a reviewed KAP label to its canonical general and optional specific slugs.
 *
 * @param term - Reviewed source material label.
 * @returns Matching canonical material pair.
 * @throws When the reviewed label has no catalog mapping.
 */
export function materialPairForTerm(term: string) {
  const pair = materialTerms[term];
  if (!pair) throw new Error(`Unmapped KAP material term: ${term}.`);
  return pair;
}

/**
 * Selects the immutable image namespace used by catalog seed records.
 *
 * Isolated previews reference the shared preview baseline. Preview seed rows
 * are non-owned; development and production own their configured objects.
 *
 * @param imageFolderPrefix - Environment image namespace.
 * @returns Image namespace that owns immutable seed objects.
 */
export function seedImageFolderPrefix(imageFolderPrefix: string): string {
  const normalized = imageFolderPrefix.replace(/^\/+|\/+$/gu, "");
  return /^images\/preview\/pr-[1-9]\d*$/u.test(normalized)
    ? "images/preview"
    : normalized;
}

/**
 * Converts a reviewed catalog snapshot timestamp into a stable seed timestamp.
 *
 * @param importedAt - ISO timestamp recorded with the reviewed source snapshot.
 * @returns Deterministic timestamp reused whenever the snapshot is applied.
 * @throws When the reviewed timestamp is invalid.
 */
export function catalogSeedTimestamp(importedAt: string): Date {
  const timestamp = new Date(importedAt);
  if (Number.isNaN(timestamp.getTime()))
    throw new Error("Catalog seed timestamp is invalid.");
  return timestamp;
}

/**
 * Loads the compact KAP fixture used by development and preview.
 *
 * @returns The reviewed KAP seed snapshot.
 */
export async function loadKapedcSeedData(): Promise<KapedcSeedSnapshot> {
  const path = fileURLToPath(
    new URL("../seed-data/kapedc.json", import.meta.url),
  );
  const snapshot = JSON.parse(
    await readFile(path, "utf8"),
  ) as KapedcSeedSnapshot;
  const products = (["spinner", "spinner-button"] as const).flatMap((type) => {
    const selected = snapshot.products
      .filter((product) => product.type === type)
      .slice(0, 21);
    const galleryIndex = selected.findIndex(
      (product) => product.images.length >= 4,
    );
    if (galleryIndex === -1)
      throw new Error(`KAP ${type} fixture has no gallery product.`);
    return selected.map((product, index) => ({
      ...product,
      images: product.images.slice(0, index === galleryIndex ? 5 : 1),
    }));
  });
  return { ...snapshot, products };
}

/** Sample notifications every seeded user receives, newest last. */
const seedNotifications = [
  {
    message:
      "Your notifications appear here and in the bell beside your account menu.",
    sendId: "seed-welcome",
    title: "Welcome to notifications",
  },
  {
    message:
      "Messages support **Markdown**, including [links](/help) and lists:\n\n- one\n- two",
    sendId: "seed-markdown",
    title: "Formatted message",
  },
  {
    message: "This notification is the newest seeded one.",
    sendId: "seed-latest",
    title: "Latest update",
  },
];

/**
 * Upserts the users and preferences needed in non-production databases.
 *
 * @param db - Database client receiving the seed values.
 * @rejects When a user read or write fails.
 * @internal
 */
export async function seedUsersAndSettings(db: ReturnType<typeof createDb>) {
  for (const value of seedUsers) {
    await db
      .insert(user)
      .values(value)
      .onConflictDoUpdate({
        set: { username: value.username },
        target: user.clerkId,
      });
  }

  const users = await db
    .select({ clerkId: user.clerkId, id: user.id })
    .from(user)
    .where(
      inArray(
        user.clerkId,
        seedUsers.map(({ clerkId }) => clerkId),
      ),
    );
  const ids = new Map(users.map(({ clerkId, id }) => [clerkId, id]));

  for (const value of seedUserSettings) {
    const userId = ids.get(value.clerkId);
    if (!userId) throw new Error(`Seed user ${value.clerkId} is missing.`);
    await db
      .insert(userSettings)
      .values({ ...value.values, userId })
      .onConflictDoUpdate({
        set: value.values,
        target: userSettings.userId,
      });
  }

  // Fixed send IDs keep reseeding from duplicating the sample notifications.
  await db
    .insert(userNotification)
    .values(
      users.flatMap(({ id }) =>
        seedNotifications.map((value) => ({ ...value, userId: id })),
      ),
    )
    .onConflictDoNothing();
}

/**
 * Upserts the canonical catalog lookup values.
 *
 * @param db - Database client receiving the seed values.
 * @rejects When a catalog read or write fails.
 * @internal
 */
export async function seedCatalog(db: ReturnType<typeof createDb>) {
  for (const value of seedProductTypes) {
    const imageAlt = value.imageAlt.trim();
    if (!imageAlt)
      throw new Error(
        `Product type ${value.slug} image description is required.`,
      );
    const imageUrl = normalizeSeedImageUrl(value.imageUrl);
    await db
      .insert(productType)
      .values({ ...value, imageAlt, imageUrl })
      .onConflictDoUpdate({
        set: { imageAlt, imageUrl, name: value.name, updatedAt: new Date() },
        target: productType.slug,
      });
  }

  const existingMakers = await db.select().from(maker);
  for (const value of [
    ...seedMakers,
    ...machinedpensMakers,
  ] as readonly SeedMaker[]) {
    const rootUrl = normalizeSeedUrl(value.rootUrl);
    if (rootUrl && !rootUrl.startsWith("https://"))
      throw new Error(`Seed maker ${value.slug} website must use HTTPS.`);
    const existing = matchSeedMaker(existingMakers, value);
    if (existing === "conflict") {
      console.warn(
        `SKIP maker ${value.slug}: its keys match different makers.`,
      );
      continue;
    }
    if (!existing) {
      // Later entries can name the same maker, so they must see this row.
      existingMakers.push(
        ...(await db
          .insert(maker)
          .values({
            ...(value.location ? seedLocationColumns(value.location) : {}),
            name: value.name,
            rootUrl,
            slug: value.slug,
          })
          .returning()),
      );
      continue;
    }
    // An existing maker keeps its name and website (N15); only a rename alias changes them.
    const renamed = value.aliases?.includes(existing.slug) ?? false;
    if (!renamed && !value.location) continue;
    await db
      .update(maker)
      .set({
        ...(value.location ? seedLocationUpdate(value.location) : {}),
        ...(renamed ? { name: value.name, slug: value.slug } : {}),
        updatedAt: new Date(),
      })
      .where(eq(maker.id, existing.id));
    if (renamed)
      Object.assign(existing, { name: value.name, slug: value.slug });
  }

  for (const value of seedMaterials) {
    await db
      .insert(material)
      .values(value)
      .onConflictDoUpdate({
        set: { name: value.name, updatedAt: new Date() },
        target: material.slug,
      });
  }

  const materials = await db.select().from(material);
  const stainlessSteel = materials.find(
    ({ slug }) => slug === "stainless-steel",
  );
  if (!stainlessSteel)
    throw new Error("Stainless Steel is missing after seeding.");
  await db
    .insert(materialSpecific)
    .values({
      materialId: stainlessSteel.id,
      name: "M390 Steel",
      slug: "m390-steel",
    })
    .onConflictDoUpdate({
      target: [materialSpecific.materialId, materialSpecific.slug],
      set: { name: "M390 Steel" },
    });

  for (const [table, values] of [
    [finish, seedFinishes],
    [colorEffect, seedColorEffects],
    [pattern, seedPatterns],
  ] as const) {
    for (const value of values) {
      await db
        .insert(table)
        .values(value)
        .onConflictDoUpdate({
          set: { name: value.name, updatedAt: new Date() },
          target: table.slug,
        });
    }
  }

  for (const value of seedColors) {
    await db
      .insert(color)
      .values(value)
      .onConflictDoUpdate({
        set: { hex: value.hex, name: value.name, updatedAt: new Date() },
        target: color.slug,
      });
  }
}

/**
 * Upserts the reviewed KAP products and their material assignments.
 *
 * @param db - Database client receiving the seed values.
 * @param snapshot - Reviewed KAP catalog snapshot.
 * @returns Persisted products paired with their source records.
 * @rejects When catalog lookups or writes fail.
 */
export async function seedKapedcProducts(
  db: ReturnType<typeof createDb>,
  snapshot: KapedcSeedSnapshot,
): Promise<SeededKapedcProduct[]> {
  const kapMakerId = await findSeedMakerId(db, "kap-edc");

  const types = await db
    .select({ id: productType.id, slug: productType.slug })
    .from(productType)
    .where(inArray(productType.slug, ["spinner", "spinner-button"]));
  const typeIds = new Map(types.map(({ id, slug }) => [slug, id]));
  const materials = await db
    .select({ id: material.id, slug: material.slug })
    .from(material);
  const materialIds = new Map(materials.map(({ id, slug }) => [slug, id]));
  const specifics = await db.select().from(materialSpecific);
  const seeded = [];
  const updatedAt = catalogSeedTimestamp(snapshot.importedAt);

  for (const value of snapshot.products) {
    const productTypeId = typeIds.get(value.type);
    if (!productTypeId)
      throw new Error(`Product type ${value.type} is missing.`);
    const productValues = {
      description: value.description || null,
      isPrivate: false,
      makerId: kapMakerId,
      name: value.name.trim(),
      ownerClerkId: seedOwnerClerkId,
      productTypeId,
      slug: value.slug,
      updatedAt,
    };
    const [seededProduct] = await db
      .insert(product)
      .values(productValues)
      .onConflictDoUpdate({
        set: productValues,
        target: [product.productTypeId, product.slug],
      })
      .returning({ id: product.id });
    if (!seededProduct)
      throw new Error(`Failed to seed KAP product ${value.name}.`);
    const sourceUrl = normalizeSeedUrl(value.sourceUrl);
    if (sourceUrl)
      await db
        .insert(productLink)
        .values({
          isValid: true,
          position: 0,
          productId: seededProduct.id,
          url: sourceUrl,
        })
        .onConflictDoUpdate({
          set: { position: 0, updatedAt: new Date() },
          target: [productLink.productId, productLink.url],
        });

    const subtype =
      value.type === "spinner"
        ? productDetailSpinner
        : productDetailSpinnerButton;
    await db
      .insert(subtype)
      .values({ id: seededProduct.id })
      .onConflictDoUpdate({
        set: { updatedAt },
        target: subtype.id,
      });

    for (const term of value.materialTerms) {
      const pair = materialPairForTerm(term);
      const materialId = materialIds.get(pair.materialSlug);
      if (!materialId)
        throw new Error(`Seed material ${pair.materialSlug} is missing.`);
      const specific = pair.specificSlug
        ? specifics.find(
            (row) =>
              row.materialId === materialId && row.slug === pair.specificSlug,
          )
        : null;
      if (pair.specificSlug && !specific)
        throw new Error(`Seed specific ${pair.specificSlug} is missing.`);
      await ensureSingleMaterialAssignment(db, {
        materialId,
        materialSpecificId: specific?.id ?? null,
        productId: seededProduct.id,
      });
    }

    seeded.push({ product: value, productId: seededProduct.id });
  }

  return seeded;
}

/**
 * Seeds each KAP image from the environment-owned or shared baseline prefix.
 *
 * @param db - Database client receiving image records.
 * @param config - Bunny storage settings for the selected environment.
 * @param seededProducts - Persisted products paired with source records.
 * @rejects When an image cannot be verified, copied, or recorded.
 */
export async function seedKapedcImages(
  db: ReturnType<typeof createDb>,
  config: SeedBunnyConfig,
  seededProducts: SeededKapedcProduct[],
): Promise<void> {
  const seedFolderPrefix = seedImageFolderPrefix(config.imageFolderPrefix);
  const storageOwned = seedFolderPrefix !== "images/preview";
  const storage = createUploadStorage({
    accessKey: config.accessKey,
    cdnBaseUrl: config.cdnBaseUrl,
    endpoint: config.endpoint,
    /**
     * Classifies transient storage responses for the operation retry loop.
     *
     * @param request - Bunny request URL or object.
     * @param init - Bunny request options.
     * @returns The permanent or successful Bunny response.
     * @rejects When Bunny returns a transient response or the request fails.
     */
    fetch: async (request, init) => {
      const response = await fetch(request, init);
      await rejectTransientBunnySeedResponse(response);
      return response;
    },
    folderPrefix: config.resourceFolderPrefix,
    imageFolderPrefix: seedFolderPrefix,
    zoneName: config.zoneName,
  });

  for (const seeded of seededProducts) {
    const images = await db
      .select({
        deletedAt: productImage.deletedAt,
        id: productImage.id,
        objectPath: productImage.objectPath,
        position: productImage.position,
        sha256: productImage.sha256,
        storageOwned: productImage.storageOwned,
        uploadedByClerkId: productImage.uploadedByClerkId,
        url: productImage.url,
      })
      .from(productImage)
      .where(eq(productImage.productId, seeded.productId));
    for (const [position, source] of seeded.product.images.entries()) {
      const target = storage.createImageTarget(source, {
        entity: "products",
        entityId: seeded.productId,
      });
      const matching = images.find(({ sha256 }) => sha256 === source.sha256);
      if (
        matching?.deletedAt === null &&
        matching.objectPath === target.objectPath
      ) {
        if (!storageOwned)
          await ensureSeedImage({
            config,
            productName: seeded.product.name,
            source,
            storage,
            storageOwned,
            target,
          });
        const uploadedByClerkId = storageOwned ? seedOwnerClerkId : null;
        if (
          matching.position !== position ||
          matching.storageOwned !== storageOwned ||
          matching.uploadedByClerkId !== uploadedByClerkId ||
          matching.url !== target.url
        )
          await db
            .update(productImage)
            .set({
              position,
              storageOwned,
              uploadedByClerkId,
              url: target.url,
            })
            .where(eq(productImage.id, matching.id));
        continue;
      }

      // Other databases may use the same image, so a failed seed keeps the upload.
      await ensureSeedImage({
        config,
        productName: seeded.product.name,
        source,
        storage,
        storageOwned,
        target,
      });
      const imageValues = {
        contentType: target.contentType,
        deletedAt: null,
        deletedByClerkId: null,
        deletedByRole: null,
        fileName: target.fileName,
        objectPath: target.objectPath,
        position,
        sha256: target.sha256,
        size: target.size,
        storageProvider: "bunny",
        storageOwned,
        uploadedByClerkId: storageOwned ? seedOwnerClerkId : null,
        url: target.url,
      };
      if (matching) {
        await db
          .update(productImage)
          .set(imageValues)
          .where(eq(productImage.id, matching.id));
      } else {
        await db.insert(productImage).values({
          ...imageValues,
          productId: seeded.productId,
        });
      }
    }
  }
}

/**
 * Gives seed makers their approved phone, links and logos, but only where the
 * maker has none. An admin's changed phone, links or logo survives a rerun, and
 * so does a removed seeded logo; a cleared phone, all links removed, or a
 * removed custom logo is filled in again.
 *
 * @param db - Database client receiving the profile values.
 * @param config - Bunny storage settings for the selected environment.
 * @param profiles - Approved profiles; defaults to the ENG-823 set.
 * @rejects When a maker is missing or a logo cannot be verified, copied, or recorded.
 * @internal
 */
export async function seedMakerProfiles(
  db: ReturnType<typeof createDb>,
  config: SeedBunnyConfig,
  profiles: readonly SeedMakerProfile[] = makerProfiles,
): Promise<void> {
  const seedFolderPrefix = seedImageFolderPrefix(config.imageFolderPrefix);
  const storageOwned = seedFolderPrefix !== "images/preview";
  const storage = createUploadStorage({
    accessKey: config.accessKey,
    cdnBaseUrl: config.cdnBaseUrl,
    endpoint: config.endpoint,
    /**
     * Classifies transient storage responses for the operation retry loop.
     *
     * @param request - Bunny request URL or object.
     * @param init - Bunny request options.
     * @returns The permanent or successful Bunny response.
     * @rejects When Bunny returns a transient response or the request fails.
     */
    fetch: async (request, init) => {
      const response = await fetch(request, init);
      await rejectTransientBunnySeedResponse(response);
      return response;
    },
    folderPrefix: config.resourceFolderPrefix,
    imageFolderPrefix: seedFolderPrefix,
    zoneName: config.zoneName,
  });
  const seeds = new Map(
    ([...seedMakers, ...machinedpensMakers] as readonly SeedMaker[]).map(
      (value) => [value.slug, value],
    ),
  );
  const rows = await db.select().from(maker);
  for (const profile of profiles) {
    const seed = seeds.get(profile.slug);
    if (!seed) throw new Error(`Seed maker ${profile.slug} is not defined.`);
    const stored = matchSeedMaker(rows, seed);
    // The catalog seed skipped this maker too.
    if (!stored || stored === "conflict") {
      console.warn(
        `SKIP maker profile ${profile.slug}: no single maker matches.`,
      );
      continue;
    }
    const makerId = stored.id;
    // Admin logo uploads take this advisory lock and admin saves lock the maker
    // row, so either waits for the seed and the seed then sees its values.
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`upload:maker:${makerId}`}, 0))`,
      );
      const [current] = await tx
        .select({ phone: maker.phone })
        .from(maker)
        .where(eq(maker.id, makerId))
        .for("update");
      if (profile.phone && !current?.phone)
        await tx
          .update(maker)
          .set({ phone: profile.phone, updatedAt: new Date() })
          .where(eq(maker.id, makerId));
      const [link] = await tx
        .select({ id: makerLink.id })
        .from(makerLink)
        .where(eq(makerLink.makerId, makerId))
        .limit(1);
      if (profile.links.length && !link)
        await tx.insert(makerLink).values(
          profile.links.map((value, position) => ({
            ...value,
            makerId,
            position,
          })),
        );
      const images = await tx
        .select({
          deletedAt: makerImage.deletedAt,
          id: makerImage.id,
          kind: makerImage.kind,
          objectPath: makerImage.objectPath,
          sha256: makerImage.sha256,
        })
        .from(makerImage)
        .where(eq(makerImage.makerId, makerId));
      for (const [kind, source] of [
        ["logo_light", profile.logo?.light],
        ["logo_dark", profile.logo?.dark],
      ] as const) {
        if (!source) continue;
        const target = storage.createImageTarget(source, {
          entity: "makers",
          entityId: makerId,
        });
        const matching = images.find(({ sha256 }) => sha256 === source.sha256);
        // A seeded logo copied from another environment, as preview is from development.
        if (
          matching?.kind === kind &&
          matching.deletedAt === null &&
          (matching.objectPath !== target.objectPath || !storageOwned)
        ) {
          await ensureSeedImage({
            config,
            productName: stored.name,
            source,
            storage,
            storageOwned,
            target,
          });
          if (matching.objectPath !== target.objectPath)
            await tx
              .update(makerImage)
              // The uploader stays, since an admin may have uploaded these bytes.
              .set({ objectPath: target.objectPath, url: target.url })
              .where(eq(makerImage.id, matching.id));
          continue;
        }
        // An admin's logo, or this one after an admin removed it, stays as it is.
        if (
          matching ||
          images.some(
            (image) => image.kind === kind && image.deletedAt === null,
          )
        )
          continue;
        await ensureSeedImage({
          config,
          productName: stored.name,
          source,
          storage,
          storageOwned,
          target,
        });
        await tx.insert(makerImage).values({
          contentType: target.contentType,
          fileName: target.fileName,
          height: source.height,
          kind,
          makerId,
          objectPath: target.objectPath,
          position: 0,
          sha256: target.sha256,
          size: target.size,
          storageProvider: "bunny",
          uploadedByClerkId: storageOwned ? seedOwnerClerkId : null,
          url: target.url,
          width: source.width,
        });
      }
    });
  }
}

/** Tiny valid PNG payloads used by generated fixture galleries. */
const sliderFixturePngs = [
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZCwAAAABJRU5ErkJggg==",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8zwAAAgEBAScY42YAAAAASUVORK5CYII=",
] as const;

/** Deterministic development Pens fixture cardinalities. */
export const pensFixtureCounts = { pens: 21, refills: 21 } as const;

/**
 * Returns the stable slug for one synthetic Pens fixture product.
 *
 * @param kind - Fixture catalog product type.
 * @param ordinal - One-based fixture number.
 * @returns Stable synthetic product slug.
 */
function pensFixtureSlug(kind: "pen" | "refill", ordinal: number): string {
  return `pocket-trash-demo-${kind}-${String(ordinal).padStart(2, "0")}`;
}

/**
 * Returns stable, valid PNG bytes for one fixture gallery position.
 *
 * @param position - Zero-based image position.
 * @returns Deterministic PNG bytes.
 */
function sliderFixtureImageBytes(position: number): Uint8Array {
  return Buffer.from(
    sliderFixturePngs[position % sliderFixturePngs.length] ??
      sliderFixturePngs[0],
    "base64",
  );
}

/**
 * Uploads and records generated fixture images without duplicating rows or
 * rewriting already-active objects on repeated seed runs.
 *
 * @param db - Database client receiving image records.
 * @param storage - Environment-scoped upload storage.
 * @param productId - Persisted fixture product identifier.
 * @param images - Ordered deterministic fixture images.
 * @rejects When image validation, upload, or persistence fails.
 */
async function seedSliderFixtureImages(
  db: ReturnType<typeof createDb>,
  storage: UploadStorage,
  productId: number,
  images: SliderFixtureImage[],
) {
  const existing = await db
    .select({
      deletedAt: productImage.deletedAt,
      id: productImage.id,
      objectPath: productImage.objectPath,
      position: productImage.position,
      sha256: productImage.sha256,
    })
    .from(productImage)
    .where(eq(productImage.productId, productId));
  for (const [position, image] of images.entries()) {
    const bytes = sliderFixtureImageBytes(position);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const target = storage.createImageTarget(
      {
        contentType: "image/png",
        fileName: `${image.key}.png`,
        sha256,
        size: bytes.byteLength,
      },
      { entity: "products", entityId: productId },
    );
    const matching = existing.find(
      (candidate) =>
        candidate.sha256 === sha256 && candidate.position === position,
    );
    if (
      matching?.deletedAt === null &&
      matching.objectPath === target.objectPath
    ) {
      if (matching.position !== position)
        await db
          .update(productImage)
          .set({ position })
          .where(eq(productImage.id, matching.id));
      continue;
    }
    await storage.putImage({
      body: bytes,
      contentLength: target.size,
      contentType: target.contentType,
      objectPath: target.objectPath,
    });
    const values = {
      contentType: target.contentType,
      deletedAt: null,
      deletedByClerkId: null,
      deletedByRole: null,
      fileName: target.fileName,
      objectPath: target.objectPath,
      position,
      sha256: target.sha256,
      size: target.size,
      storageProvider: "bunny",
      uploadedByClerkId: sliderFixtureOwnerClerkId,
      url: target.url,
    } as const;
    if (matching) {
      await db
        .update(productImage)
        .set(values)
        .where(eq(productImage.id, matching.id));
    } else {
      await db.insert(productImage).values({ ...values, productId });
    }
  }
}

/**
 * Seeds the compact synthetic Pens catalog used only by development and preview.
 *
 * @param db - Database client receiving fixture records.
 * @param storage - Environment-scoped storage receiving generated fixture images.
 * @rejects When required lookups are absent or a fixture write fails.
 */
export async function seedPensFixtures(
  db: ReturnType<typeof createDb>,
  storage: UploadStorage,
): Promise<void> {
  const [fixtureMaker] = await db
    .select({ id: maker.id })
    .from(maker)
    .where(eq(maker.slug, "pocket-trash-fixtures"))
    .limit(1);
  const types = await db
    .select({ id: productType.id, slug: productType.slug })
    .from(productType)
    .where(inArray(productType.slug, ["pen", "refill"]));
  const typeIds = new Map(types.map(({ id, slug }) => [slug, id]));
  if (!fixtureMaker || !typeIds.get("pen") || !typeIds.get("refill"))
    throw new Error("Pens fixture lookups are missing after catalog seeding.");

  const updatedAt = catalogSeedTimestamp("2026-10-10T00:00:00.000Z");
  for (const kind of ["pen", "refill"] as const) {
    const count = pensFixtureCounts[`${kind}s`];
    for (let index = 0; index < count; index += 1) {
      const ordinal = index + 1;
      const slug = pensFixtureSlug(kind, ordinal);
      const productTypeId = typeIds.get(kind);
      if (!productTypeId)
        throw new Error(`Pens fixture product type ${kind} is missing.`);
      const values = {
        approvalStatus: "approved" as const,
        description: `Synthetic ${kind} fixture for development and preview.`,
        isPrivate: false,
        makerId: fixtureMaker.id,
        name: `Pocket Trash Demo ${kind === "pen" ? "Pen" : "Refill"} ${String(ordinal).padStart(2, "0")}`,
        ownerClerkId: sliderFixtureOwnerClerkId,
        productTypeId,
        slug,
        updatedAt,
      };
      const seeded = await db.transaction(async (transaction) => {
        const [created] = await transaction
          .insert(product)
          .values(values)
          .onConflictDoUpdate({
            set: values,
            target: [product.productTypeId, product.slug],
          })
          .returning({ id: product.id });
        if (!created) throw new Error(`Failed to seed Pens fixture ${slug}.`);

        if (kind === "pen") {
          await transaction
            .insert(productDetailPen)
            .values({ id: created.id, updatedAt })
            .onConflictDoUpdate({
              set: { updatedAt },
              target: productDetailPen.id,
            });
        } else {
          await transaction
            .insert(productDetailRefill)
            .values({
              id: created.id,
              makerId: fixtureMaker.id,
              model: `DEMO-${String(ordinal).padStart(2, "0")}`,
              normalizedModel: `demo-${String(ordinal).padStart(2, "0")}`,
              updatedAt,
            })
            .onConflictDoUpdate({
              set: { updatedAt },
              target: productDetailRefill.id,
            });
        }
        return created;
      });

      const imageCount =
        kind === "pen" && index === 0
          ? 4
          : kind === "refill" && index === 0
            ? 2
            : 1;
      await seedSliderFixtureImages(
        db,
        storage,
        seeded.id,
        Array.from({ length: imageCount }, (_, position) => ({
          key: `${slug}-${String(position + 1).padStart(2, "0")}`,
        })),
      );
    }
  }
}

/**
 * Seeds the canonical reusable slider magnet configurations.
 *
 * @param db - Database client receiving idempotent preset writes.
 */
async function seedMagnetPresets(db: ReturnType<typeof createDb>) {
  for (const preset of seedSliderMagnetPresets) {
    await db
      .insert(sliderMagnetPreset)
      .values({ ...preset, magnetLayout: "2x4" })
      .onConflictDoUpdate({
        set: {
          configuration: preset.configuration,
          magnetLayout: "2x4",
          name: preset.name,
          updatedAt: new Date(),
        },
        target: sliderMagnetPreset.normalizedName,
      });
  }
}

/**
 * Seeds the compact deterministic slider catalog used by development and
 * preview deployments.
 *
 * @param db - Database client receiving fixture records.
 * @param storage - Environment-scoped storage receiving generated fixture images.
 * @rejects When required catalog lookups are missing or any write fails.
 */
export async function seedSliderFixtures(
  db: ReturnType<typeof createDb>,
  storage: UploadStorage,
): Promise<void> {
  const makersByName = new Map(
    await Promise.all(
      sliderFixtureMakers.map(
        async ({ name, slug }) =>
          [name, await findSeedMakerId(db, slug)] as const,
      ),
    ),
  );
  const typeRows = await db
    .select({ id: productType.id, slug: productType.slug })
    .from(productType)
    .where(
      inArray(productType.slug, ["slider", "slider-plate", "slider-insert"]),
    );
  const typesBySlug = new Map(typeRows.map(({ id, slug }) => [slug, id]));
  const [titanium] = await db
    .select({ id: material.id })
    .from(material)
    .where(eq(material.slug, "titanium"))
    .limit(1);
  const [machineFinish] = await db
    .select({ id: finish.id })
    .from(finish)
    .where(eq(finish.slug, "machine-finished"))
    .limit(1);
  const [solidEffect] = await db
    .select({ id: colorEffect.id })
    .from(colorEffect)
    .where(eq(colorEffect.slug, "solid"))
    .limit(1);
  const [silver] = await db
    .select({ id: color.id })
    .from(color)
    .where(eq(color.slug, "silver"))
    .limit(1);
  const patternRows = await db
    .select({ id: pattern.id, slug: pattern.slug })
    .from(pattern)
    .where(
      inArray(
        pattern.slug,
        seedPatterns.map(({ slug }) => slug),
      ),
    );
  const patternsBySlug = new Map(patternRows.map(({ id, slug }) => [slug, id]));
  if (!titanium || !machineFinish || !solidEffect || !silver)
    throw new Error(
      "Slider fixture lookups are missing after catalog seeding.",
    );

  const productIds = new Map<string, number>();
  for (const fixtureProduct of sliderFixtureCatalog.products) {
    const makerId = makersByName.get(fixtureProduct.maker);
    const productTypeId = typesBySlug.get(fixtureProduct.type);
    if (!makerId || !productTypeId)
      throw new Error(
        `Fixture lookups are missing for ${fixtureProduct.slug}.`,
      );
    const updatedAt = catalogSeedTimestamp(fixtureProduct.updatedAt);
    const productValues = {
      approvalStatus: "approved" as const,
      description: `Deterministic ${fixtureProduct.maker} development fixture.`,
      isPrivate: false,
      makerId,
      name: fixtureProduct.name,
      ownerClerkId: sliderFixtureOwnerClerkId,
      productTypeId,
      slug: fixtureProduct.slug,
      updatedAt,
    };
    const [seededProduct] = await db
      .insert(product)
      .values(productValues)
      .onConflictDoUpdate({
        set: productValues,
        target: [product.productTypeId, product.slug],
      })
      .returning({ id: product.id });
    if (!seededProduct)
      throw new Error(`Failed to seed fixture ${fixtureProduct.slug}.`);
    productIds.set(fixtureProduct.slug, seededProduct.id);

    if (fixtureProduct.type === "slider") {
      await db
        .insert(productDetailSlider)
        .values({
          id: seededProduct.id,
          includedInsertProductId: null,
          length: "52",
          lengthUnit: "mm",
          magnetLayout: "2x4",
          thickness: "12",
          thicknessUnit: "mm",
          updatedAt,
          weight: "96",
          weightUnit: "g",
          width: "24",
          widthUnit: "mm",
          usesInserts: fixtureProduct.usesInserts ?? false,
        })
        .onConflictDoUpdate({
          set: {
            includedInsertProductId: null,
            length: "52",
            lengthUnit: "mm",
            magnetLayout: "2x4",
            thickness: "12",
            thicknessUnit: "mm",
            updatedAt,
            weight: "96",
            weightUnit: "g",
            width: "24",
            widthUnit: "mm",
            usesInserts: fixtureProduct.usesInserts ?? false,
          },
          target: productDetailSlider.id,
        });
    } else if (fixtureProduct.type === "slider-plate") {
      await db
        .insert(productDetailSliderPlate)
        .values({
          id: seededProduct.id,
          updatedAt,
        })
        .onConflictDoUpdate({
          set: { updatedAt },
          target: productDetailSliderPlate.id,
        });
    } else {
      await db
        .insert(productDetailSliderInsert)
        .values({
          id: seededProduct.id,
          magnetLayout: "2x4",
          updatedAt,
        })
        .onConflictDoUpdate({
          set: { magnetLayout: "2x4", updatedAt },
          target: productDetailSliderInsert.id,
        });
    }

    await ensureSingleMaterialAssignment(db, {
      materialId: titanium.id,
      materialSpecificId: null,
      productId: seededProduct.id,
    });
    if (fixtureProduct.type === "slider-insert") continue;
    const patternId = fixtureProduct.pattern
      ? patternsBySlug.get(fixtureProduct.pattern)
      : null;
    if (fixtureProduct.pattern && !patternId)
      throw new Error(`Fixture pattern ${fixtureProduct.pattern} is missing.`);
    const [appearance] = await db
      .insert(finishOption)
      .values({
        colorEffectId: solidEffect.id,
        patternId,
        position: 0,
        productId: seededProduct.id,
      })
      .onConflictDoUpdate({
        set: { colorEffectId: solidEffect.id, patternId },
        target: [finishOption.productId, finishOption.position],
      })
      .returning({ id: finishOption.id });
    if (!appearance)
      throw new Error(`Failed to seed appearance for ${fixtureProduct.slug}.`);
    await Promise.all([
      db
        .insert(finishOptionFinish)
        .values({
          finishId: machineFinish.id,
          finishOptionId: appearance.id,
          position: 0,
        })
        .onConflictDoNothing(),
      db
        .insert(finishOptionColor)
        .values({
          colorId: silver.id,
          finishOptionId: appearance.id,
          position: 0,
        })
        .onConflictDoNothing(),
    ]);
  }

  for (const fixtureSlider of sliderFixtureCatalog.products.filter(
    ({ type }) => type === "slider",
  )) {
    const sliderProductId = productIds.get(fixtureSlider.slug);
    const plateProductId = fixtureSlider.includedPlateSlug
      ? productIds.get(fixtureSlider.includedPlateSlug)
      : null;
    const insertProductId = fixtureSlider.includedInsertSlug
      ? productIds.get(fixtureSlider.includedInsertSlug)
      : null;
    if (!sliderProductId)
      throw new Error(`Fixture assembly ${fixtureSlider.slug} is incomplete.`);
    await db
      .update(productDetailSlider)
      .set({
        includedInsertProductId: insertProductId,
        includedPlateProductId: plateProductId,
        magnetLayout: insertProductId ? null : fixtureSlider.magnetLayout,
      })
      .where(eq(productDetailSlider.id, sliderProductId));
  }

  for (const fixtureProduct of sliderFixtureCatalog.products) {
    const productId = productIds.get(fixtureProduct.slug);
    if (!productId)
      throw new Error(`Fixture image owner ${fixtureProduct.slug} is missing.`);
    await seedSliderFixtureImages(
      db,
      storage,
      productId,
      fixtureProduct.images,
    );
  }
}

/**
 * Reuses an available immutable seed object or uploads its verified cache
 * source when the selected environment owns the object or the shared baseline
 * has not been populated yet.
 *
 * @param input - Seed source, target, storage, and ownership context.
 * @rejects When availability checks, cache verification, or upload fails.
 */
async function ensureSeedImage(input: {
  /** Bunny settings used to check storage and read the import cache. */
  config: SeedBunnyConfig;
  /** Product name used in verification errors. */
  productName: string;
  /** Reviewed seed-image metadata. */
  source: KapedcSeedImage;
  /** Storage client for the selected seed namespace. */
  storage: UploadStorage;
  /** Whether this database owns the target object. */
  storageOwned: boolean;
  /** Content-addressed seed image target. */
  target: UploadTarget;
}): Promise<void> {
  if (!input.storageOwned) {
    // Bunny Storage, not the CDN, because the CDN rejects image requests without a token.
    const response = await bunnySeedRequest(
      "shared image availability check",
      async () =>
        await fetch(storageObjectUrl(input.config, input.target.objectPath), {
          headers: { AccessKey: input.config.accessKey },
          method: "GET",
          signal: AbortSignal.timeout(30_000),
        }),
      async (response) => {
        await response.body?.cancel();
        return response;
      },
    );
    if (response.ok) return;
    if (response.status !== 404)
      throw new Error(
        `Shared seed image availability check failed: ${response.status}.`,
      );
  }

  const bytes = await downloadCacheObject(
    input.config,
    input.source.cacheObjectPath,
  );
  if (
    bytes.byteLength !== input.source.size ||
    createHash("sha256").update(bytes).digest("hex") !== input.source.sha256
  ) {
    throw new Error(
      `Cached image verification failed for ${input.productName}.`,
    );
  }
  await bunnySeedOperation(
    "image upload",
    async () =>
      await input.storage.putImage({
        body: bytes,
        contentLength: input.target.size,
        contentType: input.target.contentType,
        objectPath: input.target.objectPath,
      }),
  );
}

/**
 * Seeds every approved non-production baseline record.
 *
 * @param db - Database client receiving the seed values.
 * @param bunnyConfig - Bunny settings used for product images.
 */
export async function seedDatabase(
  db: ReturnType<typeof createDb>,
  bunnyConfig: SeedBunnyConfig,
): Promise<void> {
  await seedUsersAndSettings(db);
  await seedCatalog(db);
  await seedMagnetPresets(db);
  const snapshot = await loadKapedcSeedData();
  const products = await seedKapedcProducts(db, snapshot);
  await seedKapedcImages(db, bunnyConfig, products);
  await seedMakerProfiles(db, bunnyConfig);
  await seedSliderFixtures(
    db,
    createUploadStorage({
      accessKey: bunnyConfig.accessKey,
      cdnBaseUrl: bunnyConfig.cdnBaseUrl,
      endpoint: bunnyConfig.endpoint,
      folderPrefix: bunnyConfig.resourceFolderPrefix,
      imageFolderPrefix: bunnyConfig.imageFolderPrefix,
      zoneName: bunnyConfig.zoneName,
    }),
  );
  await seedPensFixtures(
    db,
    createUploadStorage({
      accessKey: bunnyConfig.accessKey,
      cdnBaseUrl: bunnyConfig.cdnBaseUrl,
      endpoint: bunnyConfig.endpoint,
      folderPrefix: bunnyConfig.resourceFolderPrefix,
      imageFolderPrefix: bunnyConfig.imageFolderPrefix,
      zoneName: bunnyConfig.zoneName,
    }),
  );
}

/**
 * Downloads a reviewed image from the restricted import cache.
 *
 * @param config - Bunny storage settings.
 * @param objectPath - Validated import-cache object path.
 * @returns Downloaded image bytes.
 * @rejects When the path is invalid or Bunny cannot return the object.
 */
async function downloadCacheObject(
  config: SeedBunnyConfig,
  objectPath: string,
): Promise<Uint8Array> {
  if (
    !/^imports\/(?:kapedc\/\d+|maker-logos)\/[a-zA-Z0-9._-]+$/u.test(objectPath)
  )
    throw new Error("Invalid seed image cache path.");
  const result = await bunnySeedRequest(
    "image cache download",
    async () =>
      await fetch(storageObjectUrl(config, objectPath), {
        headers: { AccessKey: config.accessKey },
        signal: AbortSignal.timeout(30_000),
      }),
    async (response) => ({
      bytes: response.ok ? new Uint8Array(await response.arrayBuffer()) : null,
      response,
    }),
  );
  if (!result.response.ok)
    throw new Error(
      `Bunny image cache download failed: ${result.response.status}.`,
    );
  if (!result.bytes) throw new Error("Bunny image cache download was empty.");
  return result.bytes;
}

/**
 * Builds the Bunny Storage API URL for one object.
 *
 * @param config - Bunny storage endpoint and zone.
 * @param objectPath - Zone-relative object path.
 * @returns Storage API URL with each path segment encoded.
 */
function storageObjectUrl(config: SeedBunnyConfig, objectPath: string) {
  const encodedPath = objectPath.split("/").map(encodeURIComponent).join("/");
  return `${config.endpoint.replace(/\/+$/u, "")}/${encodeURIComponent(config.zoneName)}/${encodedPath}`;
}

/**
 * Runs one idempotent Bunny seed request with bounded exponential backoff.
 *
 * Only timeouts, network failures, rate limits, and selected server statuses
 * retry. Permanent responses remain available to the caller for immediate,
 * operation-specific failure handling.
 *
 * @template T - Consumed response type.
 * @param operation - Human-readable seed operation for exhaustion errors.
 * @param request - Idempotent Bunny request to attempt.
 * @param consume - Response consumer that must complete within the attempt.
 * @returns The consumed value from the first permanent or successful response.
 * @rejects When a permanent request error occurs or transient attempts exhaust.
 */
async function bunnySeedRequest<T>(
  operation: string,
  request: () => Promise<Response>,
  consume: BunnySeedResponseConsumer<T>,
): Promise<T> {
  return await bunnySeedOperation(operation, async () => {
    const response = await request();
    await rejectTransientBunnySeedResponse(response);
    try {
      return await consume(response);
    } catch (error) {
      if (isTransientBunnySeedError(error))
        await response.body?.cancel().catch(() => undefined);
      throw error;
    }
  });
}

/**
 * Rejects a retryable Bunny response after releasing its body.
 *
 * @param response - Bunny response to classify.
 * @rejects When the response status is transient.
 */
async function rejectTransientBunnySeedResponse(
  response: Response,
): Promise<void> {
  if (!retryableBunnySeedStatuses.has(response.status)) return;
  await response.body?.cancel().catch(() => undefined);
  throw new TransientBunnySeedError(`Bunny returned ${response.status}.`);
}

/**
 * Runs one idempotent Bunny seed operation with bounded exponential backoff.
 *
 * @template T - Operation result type.
 * @param operation - Human-readable seed operation for exhaustion errors.
 * @param attemptOperation - Complete idempotent operation to retry.
 * @returns The first successful operation result.
 * @rejects When a permanent error occurs or transient attempts exhaust.
 */
async function bunnySeedOperation<T>(
  operation: string,
  attemptOperation: () => Promise<T>,
): Promise<T> {
  let lastFailure: unknown;
  for (let attempt = 1; attempt <= bunnySeedMaxAttempts; attempt += 1) {
    try {
      return await attemptOperation();
    } catch (error) {
      if (!isTransientBunnySeedError(error)) throw error;
      lastFailure = error;
    }

    if (attempt === bunnySeedMaxAttempts)
      throw new Error(
        `Bunny seed ${operation} failed after ${attempt} attempts. It is safe to rerun pnpm db:seed after Bunny recovers.`,
        { cause: lastFailure },
      );
    await new Promise<void>((resolve) =>
      setTimeout(resolve, bunnySeedBackoffMs * 2 ** (attempt - 1)),
    );
  }

  throw new Error(`Bunny seed ${operation} retry invariant failed.`);
}

/**
 * Reports whether a rejected Bunny request is safe to retry.
 *
 * @param error - Request rejection to classify.
 * @returns Whether the rejection represents a timeout or network failure.
 */
function isTransientBunnySeedError(error: unknown): boolean {
  const cause =
    error instanceof TypeError && error.cause && typeof error.cause === "object"
      ? error.cause
      : null;
  const code = cause && "code" in cause ? cause.code : null;
  return (
    error instanceof TransientBunnySeedError ||
    (error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError")) ||
    (typeof code === "string" && retryableBunnySeedErrorCodes.has(code))
  );
}

/**
 * Reads the Bunny settings required by the seed command.
 *
 * @returns Validated Bunny seed configuration.
 * @throws When a required environment variable is missing.
 */
function readBunnyConfig(): SeedBunnyConfig {
  const entries = {
    accessKey: [
      "BUNNY_STORAGE_ACCESS_KEY",
      process.env.BUNNY_STORAGE_ACCESS_KEY,
    ],
    cdnBaseUrl: ["BUNNY_CDN_BASE_URL", process.env.BUNNY_CDN_BASE_URL],
    endpoint: ["BUNNY_STORAGE_ENDPOINT", process.env.BUNNY_STORAGE_ENDPOINT],
    imageFolderPrefix: [
      "BUNNY_IMAGE_FOLDER_PREFIX",
      process.env.BUNNY_IMAGE_FOLDER_PREFIX,
    ],
    resourceFolderPrefix: [
      "BUNNY_RESOURCE_FOLDER_PREFIX",
      process.env.BUNNY_RESOURCE_FOLDER_PREFIX,
    ],
    zoneName: ["BUNNY_STORAGE_ZONE_NAME", process.env.BUNNY_STORAGE_ZONE_NAME],
  } as const;
  for (const [, [name, value]] of Object.entries(entries))
    if (!value) throw new Error(`${name} is required to seed KAP images.`);
  return Object.fromEntries(
    Object.entries(entries).map(([key, [, value]]) => [key, value]),
  ) as SeedBunnyConfig;
}

/**
 * Seeds the configured database with canonical catalog lookup values.
 *
 * @rejects When the database URL is absent or seeding fails.
 */
async function main() {
  const env = createDatabaseEnv({ DATABASE_URL: process.env.DATABASE_URL });
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required to seed the database.");
  }

  await seedDatabase(
    createDb({ databaseUrl: env.DATABASE_URL }),
    readBunnyConfig(),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
