import type { AuditJsonObject, Database } from "@package/database";
import { schema } from "@package/database";
import { type Logger, loggerMessages } from "@package/logger";
import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { type Actor, hasPermission } from "../../authorization.js";
import { nextAvailableSlug, slugify } from "../../catalog-slug.js";
import {
  type CollectionItemStatusSearch,
  getPenPartRoles,
  normalizeCatalogSearch,
  normalizeCollectionName,
  type PenPartRole,
  penPartInterchangeabilityKeys,
  penPartNeedsCustomization,
  penPartRoles,
} from "../../catalog-terminology.js";
import {
  type CollectionAddInput,
  isPenCollectionProductType,
  toFinishWriteOption,
} from "../../collection-input.js";
import {
  type SliderMagnetConfiguration,
  type SliderMagnetLayout,
  sliderClickCount,
  sliderMagnetConfigurationIsValid,
  sliderMagnetLayoutDetails,
  sliderMagnetLayouts,
} from "../../constants.js";
import type {
  FountainPenDetails,
  FountainPenItemDetails,
  FountainPenItemWrite,
  FountainPenWrite,
  NibDetails,
  NibItemDetails,
  NibItemWrite,
  NibWrite,
} from "../../fountain-pens.js";
import {
  type Geocode,
  type GeocodeResult,
  geocoderUnavailable,
} from "../../geocoding.js";
import { hashLogIdentifier, loggedMutation } from "../../logging.js";
import { type MakerLink, makerLinksSchema } from "../../maker-links.js";
import {
  isCompleteOrEmptyAddress,
  type MakerAddress,
  type MakerLocation,
  sameMakerAddress,
  toPublicMakerLocation,
} from "../../maker-location.js";
import {
  type MakerPhone,
  parseMakerPhone,
  toMakerPhone,
} from "../../maker-phone.js";
import type {
  DimensionMeasurement,
  DimensionUnit,
  WeightMeasurement,
  WeightUnit,
} from "../../measurements.js";
import { SEARCH_QUERY_MIN_LENGTH } from "../../search-limits.js";
import {
  assertMaterialScope,
  attachImages as attachStoredImages,
  lockTarget,
  selectCollectionCover as selectStoredCover,
} from "../../storage/image-records.js";
import { queueObjectDeletions } from "../../storage/object-lifecycle.js";
import type {
  UploadActor,
  UploadedFile,
  UploadTarget,
} from "../../storage/types.js";
import { collectionAudit, writeCollectionAudit } from "../audit/collections.js";
import type { AuditService } from "../audit/index.js";
import {
  productAudit,
  writeProductAdminAudit,
  writeProductAudit,
} from "../audit/products.js";
import { notifyApprovalDecision } from "../notifications/index.js";
import { searchQueryExpression } from "../search/index.js";
import type { UsersService } from "../users/index.js";
import { CollectionRuleError } from "./collection-rule-error.js";
import {
  collectionDeletionState,
  collectionItemDeletionState,
} from "./deletion-state.js";
import {
  assertFountainPenProduct,
  type FountainPenOptions,
  fountainPenItemAuditState,
  listFountainPenOptions,
  loadFountainPenItems,
  loadFountainPenProducts,
  writeFountainPenItem,
  writeFountainPenProduct,
  writeNibItem,
  writeNibProduct,
} from "./fountain-pens.js";

/** Entry reason codes accepted by collection lifecycle writes. */
export const collectionOwnershipEntryReasons = schema.ownershipEntryReasons;
/** Exit reason codes accepted by collection lifecycle writes. */
export const collectionOwnershipExitReasons = schema.ownershipExitReasons;

/**
 * Error raised for collection button already installed.
 */
export class CollectionButtonAlreadyInstalledError extends CollectionRuleError {
  /**
   * Creates the error reported when a button is already assigned elsewhere.
   */
  constructor() {
    super(
      "conflict",
      "Collection button is already installed on another spinner.",
    );
    this.name = "CollectionButtonAlreadyInstalledError";
  }
}

/** Error raised when a slider component is already installed elsewhere. */
export class CollectionSliderComponentAlreadyInstalledError extends CollectionRuleError {
  /** Creates the error reported when a plate or insert is assigned elsewhere. */
  constructor() {
    super(
      "conflict",
      "Collection component is already installed on another slider.",
    );
    this.name = "CollectionSliderComponentAlreadyInstalledError";
  }
}

/** Error raised when an installed component tries to control inherited privacy. */
export class CollectionItemPrivacyInheritedError extends CollectionRuleError {
  /** Parent assembly item that owns the effective privacy state. */
  readonly parentCollectionItemId: number;

  /**
   * Creates the inherited-privacy error.
   *
   * @param parentCollectionItemId - Parent assembly controlling privacy.
   */
  constructor(parentCollectionItemId: number) {
    super("invalid", "Privacy is inherited from the installed parent.");
    this.name = "CollectionItemPrivacyInheritedError";
    this.parentCollectionItemId = parentCollectionItemId;
  }
}

/** Error raised when a component makes a public assembly unsafe to expose. */
export class CollectionAssemblyPrivacyBlockedError extends CollectionRuleError {
  /** Safe component label suitable for localized error interpolation. */
  readonly blockerName: string;

  /** Component kind that blocked the operation. */
  readonly componentType: "spinner-button" | "slider-insert" | "slider-plate";

  /** Whether publishing or installation was blocked. */
  readonly operation: "install" | "publish";

  /**
   * Creates an assembly privacy blocker error.
   *
   * @param input - Safe blocker label, component type, and blocked operation.
   */
  constructor(input: {
    /** Safe component label suitable for display. */
    blockerName: string;
    /** Kind of installed assembly component. */
    componentType: "spinner-button" | "slider-insert" | "slider-plate";
    /** Public operation rejected by the blocker. */
    operation: "install" | "publish";
  }) {
    super(
      "conflict",
      `${input.componentType} “${input.blockerName}” blocks this ${input.operation} operation.`,
    );
    this.name = "CollectionAssemblyPrivacyBlockedError";
    this.blockerName = input.blockerName;
    this.componentType = input.componentType;
    this.operation = input.operation;
  }
}

/**
 * Returns the violated PostgreSQL unique or check constraint name.
 *
 * @param error - Candidate error.
 * @returns Constraint name, or `undefined` for other errors.
 */
function uniqueConstraint(error: unknown): string | undefined {
  const databaseError =
    error instanceof Error && error.cause !== undefined ? error.cause : error;
  if (
    typeof databaseError === "object" &&
    databaseError !== null &&
    "code" in databaseError &&
    (databaseError.code === "23505" || databaseError.code === "23514") &&
    "constraint" in databaseError &&
    typeof databaseError.constraint === "string"
  ) {
    return databaseError.constraint;
  }
  return undefined;
}

/**
 * Catalog name conflict messages.
 */
const catalogNameConflictMessages: Record<string, string> = {
  color_name_case_insensitive_unique: "Color name already exists.",
  finish_name_case_insensitive_unique: "Finish name already exists.",
  makers_name_case_insensitive_unique: "Maker name already exists.",
  makers_root_url_unique: "Maker root URL already exists.",
  makers_slug_unique: "Maker slug already exists.",
  material_specific_parent_name_unique:
    "web.materials.validation.duplicateSpecific",
  material_specific_parent_slug_unique:
    "web.materials.validation.slugCollision",
  materials_slug_unique: "web.materials.validation.slugCollision",
  material_specific_parent_name_protection:
    "web.materials.validation.parentNameConflict",
  material_specific_immutable_parent:
    "web.materials.validation.immutableParent",
  materials_name_case_insensitive_unique: "Material name already exists.",
  pattern_name_case_insensitive_unique: "Pattern name already exists.",
  catalog_terminology_alias_scope_value_unique:
    "Alias already exists for this maker and concept.",
  catalog_terminology_alias_preferred_unique:
    "A preferred alias already exists for this maker and concept.",
};

/**
 * Maps a collection constraint violation a user can cause to a {@link CollectionRuleError}.
 *
 * @param error - Candidate database error.
 * @returns Never returns.
 * @throws The mapped rule error, or the original error when unmatched.
 */
function mapCollectionConstraint(error: unknown): never {
  const cause =
    error instanceof Error && error.cause !== undefined ? error.cause : error;
  const constraint =
    typeof cause === "object" &&
    cause !== null &&
    "constraint" in cause &&
    typeof cause.constraint === "string"
      ? cause.constraint
      : "";
  if (constraint === "user_collection_owner_name_unique")
    throw new CollectionRuleError("conflict", "Collection name is in use.");
  if (
    constraint === "collection_detail_pen_gLja9tHDjTkh_fkey" ||
    (constraint.startsWith("collection_detail_pen") &&
      constraint.includes("refill"))
  )
    throw new CollectionRuleError("invalid", "Installed refill is invalid.");
  throw error;
}

/**
 * Maps catalog name conflict.
 *
 * @param error - Candidate error.
 * @returns Never returns.
 * @throws The mapped name-conflict error, or the original error when unmatched.
 */
function mapCatalogNameConflict(error: unknown): never {
  const message = catalogNameConflictMessages[uniqueConstraint(error) ?? ""];
  if (message) throw new Error(message);
  throw error;
}

/**
 * Product category supported by the spinner catalog.
 */
export type CatalogProductType =
  | "fountain-pen"
  | "nib"
  | "pen"
  | "pen-actuator"
  | "pen-clip"
  | "pen-mechanism"
  | "pen-tip"
  | "pen-top-cap"
  | "refill"
  | "slider"
  | "slider-insert"
  | "slider-plate"
  | "spinner"
  | "spinner-button";

/** Product types supported by the pre-Pens catalog editor. */
export type WritableCatalogProductType = Extract<
  CatalogProductType,
  | "fountain-pen"
  | "nib"
  | "pen"
  | "pen-actuator"
  | "pen-clip"
  | "pen-mechanism"
  | "pen-tip"
  | "pen-top-cap"
  | "refill"
  | "slider"
  | "slider-insert"
  | "slider-plate"
  | "spinner"
  | "spinner-button"
>;

/** Product-type fields used by catalog forms, directories, and configuration. */
export type CatalogProductTypeSummary = {
  /** Database identifier. */
  id: number;
  /** Description of the category image. */
  imageAlt: string;
  /** Stable category image URL. */
  imageUrl: string;
  /** Whether the type belongs in Parts and Accessories. */
  isPartOrAccessory: boolean;
  /** Display name. */
  name: string;
  /** URL-safe identifier. */
  slug: string;
};

/** Product type and its effective public Trends inclusion state. */
export type TrendsProductTypeConfiguration = {
  /** Database identifier. */
  id: number;
  /** Whether this type is currently included in public Trends. */
  includeInTrends: boolean;
  /** Whether this type is a configurable secondary type. */
  isPartOrAccessory: boolean;
  /** Display name. */
  name: string;
  /** URL-safe identifier. */
  slug: string;
};

/** Public catalog-product count for one primary product type. */
export type PublicProductTypeTrend = {
  /** Exact number of distinct approved public catalog products. */
  count: number;
  /** Stable product-type database identifier. */
  productTypeId: number;
  /** Product-type display name. */
  productTypeName: string;
};

/** Registered canonical namespace supported by catalog terminology. */
export type CatalogTerminologyNamespace = "product-type";

/** Maker-scoped catalog terminology alias exposed to clients. */
export type CatalogTerminologyAlias = {
  /** Registered canonical key named by the alias. */
  canonicalKey: CatalogProductType;
  /** Registered namespace containing the canonical key. */
  canonicalNamespace: CatalogTerminologyNamespace;
  /** Creation timestamp. */
  createdAt: Date;
  /** Database identifier. */
  id: number;
  /** Whether this is the maker's display term for the concept. */
  isPreferred: boolean;
  /** User-visible, non-localized catalog name. */
  label: string;
  /** Maker identifier scoping the alias. */
  makerId: number;
  /** Maker display name. */
  makerName: string;
  /** Stable comparison value. */
  normalizedValue: string;
  /** Last-updated timestamp. */
  updatedAt: Date;
};

/**
 * Narrows a persisted product-type slug to the supported exhaustive union.
 *
 * @param value - Product-type slug loaded from the database.
 * @returns The supported product type.
 * @throws When the catalog contains an unsupported product type.
 */
function catalogProductType(value: string): CatalogProductType {
  switch (value) {
    case "slider":
    case "slider-insert":
    case "slider-plate":
    case "spinner":
    case "spinner-button":
    case "pen":
    case "fountain-pen":
    case "nib":
    case "pen-actuator":
    case "pen-clip":
    case "pen-mechanism":
    case "pen-tip":
    case "pen-top-cap":
    case "refill":
      return value;
    default:
      throw new Error(`Unsupported catalog product type: ${value}`);
  }
}

export {
  type SliderMagnetConfiguration,
  type SliderMagnetLayout,
  sliderClickCount,
  sliderMagnetConfigurationIsValid,
  sliderMagnetLayoutDetails,
  sliderMagnetLayouts,
};

/** Durable review state for a catalog product or collection item. */
export type CatalogApprovalStatus = "approved" | "pending" | "rejected";
/** Administrative transition accepted by a catalog approval workflow. */
export type CatalogApprovalAction = "approve" | "reject" | "reverse";
/** Outcome of one approval decision. */
export type ApprovalDecisionResult = {
  /** Resulting durable approval state. */
  approvalStatus: CatalogApprovalStatus;
  /** Owner notified in the decision's transaction, for a push after commit; `null` when none. */
  notifiedClerkId: string | null;
};
/** Product approval state retained for existing service consumers. */
export type ProductApprovalStatus = CatalogApprovalStatus;
/** Product approval action retained for existing service consumers. */
export type ProductApprovalAction = CatalogApprovalAction;

/**
 * Shared identity and routing fields for catalog reference data.
 */
export type CatalogLookup = {
  /**
   * Database identifier.
   */
  id: number;
  /**
   * Display name.
   */
  name: string;
  /**
   * URL-safe identifier.
   */
  slug: string;
};

/** Maker profile shared by catalog forms and administration routes. */
export type CatalogMaker = {
  /** Optional Markdown profile description. */
  description: string | null;
  /** Database identifier. */
  id: number;
  /** Ordered active images, plus archived images for authorized administration reads. */
  images: CatalogImage[];
  /** Websites and social links in display order. */
  links: MakerLink[];
  /** The logo for each theme; with one, it shows in both. */
  logo: MakerLogos;
  /** Public address and coordinates; public reads round the coordinates to 2 decimals. */
  location: MakerLocation | null;
  /** Display name. */
  name: string;
  /** Public phone number, or null. */
  phone: MakerPhone | null;
  /** Optional external website root URL. */
  rootUrl: string | null;
  /** Stable public URL identifier. */
  slug: string;
};

/** A saved maker profile with the place its new address was looked up to. */
export type SavedCatalogMaker = CatalogMaker & {
  /** The looked-up place when this save changed the address to a non-empty one, otherwise `null`. */
  pin: GeocodeResult | null;
};

/** A maker logo for one theme. */
export type MakerLogo = {
  /** Pixel height. */
  height: number;
  /** Storage object path, for signing. */
  objectPath: string;
  /** Unsigned CDN URL. */
  url: string;
  /** Pixel width. */
  width: number;
};

/** A maker's logos for the light and dark themes. */
export type MakerLogos = {
  /** Logo for the dark theme, or `null`. */
  dark: MakerLogo | null;
  /** Logo for the light theme, or `null`. */
  light: MakerLogo | null;
};

/** Public maker directory entry with visibility-filtered catalog totals. */
export type PublicMakerSummary = Omit<CatalogMaker, "links" | "logo"> & {
  /** Distinct public collection items associated with the maker. */
  collectionItemCount: number;
  /** Distinct approved public products associated with the maker. */
  productCount: number;
};

/** A located maker as the public maker map shows it. */
export type PublicMakerPin = {
  /** City, or `null` when the address names only a postal code. */
  city: string | null;
  /** ISO 3166-1 alpha-2 country code. */
  countryCode: string;
  /** Maker id, matching directory search results. */
  id: number;
  /** Latitude, rounded to 2 decimals (about 1 km). */
  latitude: number;
  /** Longitude, rounded to 2 decimals. */
  longitude: number;
  /** Display name. */
  name: string;
  /** Top-level product type slugs of the maker's public products, by type name. */
  productTypes: string[];
  /** Province or state, or `null`. */
  region: string | null;
  /** Stable maker slug. */
  slug: string;
};

/** Public maker profile with its visibility-filtered related catalog data. */
export type PublicMakerDetail = CatalogMaker & {
  /** Distinct owned and unsold public collection items associated with the maker. */
  collectionItems: UserCollectionItem[];
  /** Distinct approved public products associated with the maker. */
  products: CatalogProduct[];
};

/** Exact product relationship describing a component sold with a parent. */
export type CatalogIncludedComponent = CatalogLookup & {
  /** Canonical component product type. */
  productTypeSlug: "slider-insert" | "slider-plate";
};

/**
 * Catalog color lookup with its hexadecimal display value.
 */
export type CatalogColor = CatalogLookup & {
  /**
   * Hexadecimal color value.
   */
  hex: string;
};

/**
 * Appearance option with its optional pattern, effect, colors, and finish layers.
 */
export type CatalogFinishOption = {
  /**
   * Visual effect applied across the option, or `null` for none.
   */
  colorEffect: CatalogLookup | null;
  /**
   * Ordered colors in the option.
   */
  colors: CatalogColor[];
  /**
   * Ordered surface finishes in the option.
   */
  finishes: CatalogLookup[];
  /**
   * Finish-option database identifier.
   */
  id: number;
  /**
   * Reusable surface pattern, or `null` for none.
   */
  pattern: CatalogLookup | null;
};

/**
 * Authenticated actor whose permissions control catalog visibility.
 */
export type CatalogViewer = Actor;

/** Number of products in one page of product search results. */
export const productSearchPageSize = 20;

/** A proposed product to compare with existing products. */
export type SimilarProductsInput = {
  /** Product to leave out, when editing it. */
  exceptProductId?: number;
  /** Maker of the proposed product. */
  makerId: number;
  /** Proposed product name. */
  name: string;
  /** Product type slug of the proposed product. */
  productTypeSlug: string;
  /** Viewer whose visible products are compared. */
  viewer: CatalogViewer;
};

/** An existing product that may duplicate a proposed one. */
export type SimilarProduct = {
  /** Review state of the product. */
  approvalStatus: string;
  /** Product identifier. */
  id: number;
  /** Product name. */
  name: string;
  /** Product slug. */
  slug: string;
};

/** One page of product search results. */
export type CatalogProductSearchPage = {
  /** Matching products in ranked order. */
  items: CatalogProduct[];
  /** One-based page number. */
  page: number;
  /** Products per page. */
  pageSize: number;
  /** Matching products across all pages. */
  total: number;
};

/**
 * Stored catalog image metadata, ordering, and soft-deletion state.
 */
export type CatalogImage = {
  /** Optional alloy or grade association for material images. */
  materialSpecificId?: number | null;
  /**
   * Content type.
   */
  contentType: string;
  /**
   * Created timestamp.
   */
  createdAt: Date;
  /**
   * Deleted timestamp.
   */
  deletedAt: Date | null;
  /**
   * Deleted by Clerk user identifier.
   */
  deletedByClerkId: string | null;
  /**
   * Deleted by role.
   */
  deletedByRole: "admin" | "owner" | null;
  /**
   * File name.
   */
  fileName: string;
  /**
   * Image database identifier.
   */
  id: number;
  /**
   * Object path.
   */
  objectPath: string;
  /**
   * Display order position.
   */
  position: number;
  /**
   * File size in bytes.
   */
  size: number;
  /**
   * Public image URL.
   */
  url: string;
};

/** One canonical material component in an offered product assignment. */
export type ProductMaterialComponent = CatalogLookup & {
  /** Canonical alloy or grade, or null for the generic material. */
  specific: CatalogLookup | null;
};

/** One currently offered product material combination. */
export type ProductMaterialAssignment = {
  /** Stable product-material assignment identifier. */
  assignmentId: number;
  /** Canonical components in stable query order. */
  materials: ProductMaterialComponent[];
  /** Optional weight recorded specifically for this assignment. */
  weight: WeightMeasurement | null;
};

/** Canonical material pair supplied to a product write. */
export type MaterialSelection = {
  /** General material identifier. */
  materialId: number;
  /** Alloy or grade identifier belonging to that general material. */
  materialSpecificId: number | null;
};

/** Non-empty canonical material combination supplied to a product write. */
export type MaterialCombination = {
  /** General and optional specific materials in the combination. */
  materials: MaterialSelection[];
  /** Optional weight recorded specifically for this combination. */
  weight: WeightMeasurement | null;
};

/** Canonical alloy or grade exposed to catalog forms and administrators. */
export type MaterialSpecific = CatalogLookup & {
  /** Immutable general material identifier. */
  materialId: number;
  /** Optional Markdown description. */
  description: string | null;
};

/** Material content and image state exposed to product administrators. */
export type AdminMaterial = CatalogLookup & {
  /** Canonical alloys and grades sorted by name. */
  specifics: MaterialSpecific[];
  /** Optional Markdown description. */
  description: string | null;
  /** Active and soft-deleted material images in display order. */
  images: CatalogImage[];
};

/** Material content shown in the administrator directory. */
export type AdminMaterialSummary = CatalogLookup & {
  /** Optional Markdown description. */
  description: string | null;
};

/** Material summary exposed by the public directory. */
export type PublicMaterialSummary = CatalogLookup & {
  /** Number of visible, currently owned collection items assigned directly to the material. */
  collectionItemCount: number;
  /** First active image in display order, or `null` when no image is available. */
  leadImage: CatalogImage | null;
  /** Number of visible approved products assigned to the material. */
  productCount: number;
};

/** Public usage and lead image for one canonical specific. */
export type PublicMaterialSpecificSummary = MaterialSpecific & {
  /** Visible currently owned items using this exact pair. */
  collectionItemCount: number;
  /** First active image within this specific, or null. */
  leadImage: CatalogImage | null;
  /** Distinct visible approved products offering this exact pair. */
  productCount: number;
};

/** Material content and related public catalog records exposed by its detail page. */
export type PublicMaterial = PublicMaterialSummary & {
  /** Exact-specific context, or null for an aggregated general page. */
  specific: MaterialSpecific | null;
  /** Non-empty specifics in name order; empty on an exact-specific page. */
  specifics: PublicMaterialSpecificSummary[];
  /** Optional Markdown description. */
  description: string | null;
  /** Visible collection items assigned directly to this material. */
  collectionItems: UserCollectionItem[];
  /** Active images in stable display order. */
  images: CatalogImage[];
  /** Visible approved products assigned to this material. */
  products: CatalogProduct[];
};

/**
 * Entity kinds that can own catalog images.
 */
export type CatalogImageTargetType =
  | "collection"
  | "collection_item"
  | "material"
  | "maker"
  | "product";
/**
 * Soft-deleted image with ownership and target context for restoration.
 */
export type CatalogImageTrashItem = CatalogImage & {
  /**
   * Owner Clerk user identifier.
   */
  ownerClerkId: string | null;
  /**
   * Target identifier.
   */
  targetId: number;
  /**
   * Target name.
   */
  targetName: string;
  /**
   * Target type.
   */
  targetType: CatalogImageTargetType;
};

/**
 * Ordered finish option submitted during a product write.
 */
export type ProductWriteFinishOption = {
  /**
   * Color effect identifier.
   */
  colorEffectId: number | null;
  /**
   * Color identifiers.
   */
  colorIds: number[];
  /**
   * Finish identifiers.
   */
  finishIds: number[];
  /**
   * Pattern identifier.
   */
  patternId?: number | null;
};

/** Durable setup snapshot belonging to one owned insert. */
export type SliderMagnetPreset = {
  /** Preset identifier. */
  id: number;
  /** Preset display name. */
  name: string;
  /** Physical layout required by the configuration. */
  magnetLayout: SliderMagnetLayout;
  /** Snapshot copied when the preset is applied. */
  configuration: SliderMagnetConfiguration;
};

/** Effective setup displayed for an owned slider. */
export type EffectiveSliderSetup = {
  /** Effective click count, or `null` when not recorded. */
  clickCount: number | null;
  /** Effective layout, or `null` when not recorded. */
  configuration: SliderMagnetConfiguration | null;
  /** Effective immutable physical layout, when known. */
  magnetLayout: SliderMagnetLayout | null;
  /** Physical or catalog source selected by the fallback rules. */
  source:
    | "body-hosted"
    | "included-insert"
    | "installed-insert"
    | "not-recorded";
};

/**
 * Resolves an owned slider's effective setup without blending partial snapshots.
 *
 * @param input - Physical hosts and the owned snapshot.
 * @returns The effective setup and its provenance.
 */
export function resolveEffectiveSliderSetup(input: {
  /** Slider-owned layout, when the slider or generic insert is the physical host. */
  bodyMagnetLayout: SliderMagnetLayout | null;
  /** Exact catalog-supplied insert layout, when present. */
  includedInsertMagnetLayout: SliderMagnetLayout | null;
  /** Current installed insert layout, when present. */
  installedInsertMagnetLayout: SliderMagnetLayout | null;
  /** Durable owned configuration snapshot. */
  magnetConfiguration?: SliderMagnetConfiguration | null;
}): EffectiveSliderSetup {
  const magnetLayout =
    input.installedInsertMagnetLayout ??
    input.includedInsertMagnetLayout ??
    input.bodyMagnetLayout;
  if (magnetLayout)
    return {
      clickCount: sliderClickCount(magnetLayout),
      configuration: sliderMagnetConfigurationIsValid(
        input.magnetConfiguration,
        magnetLayout,
      )
        ? input.magnetConfiguration
        : null,
      magnetLayout,
      source: input.installedInsertMagnetLayout
        ? "installed-insert"
        : input.includedInsertMagnetLayout
          ? "included-insert"
          : "body-hosted",
    };
  return {
    clickCount: null,
    configuration: null,
    magnetLayout: null,
    source: "not-recorded",
  };
}

/**
 * Fully hydrated catalog product returned to callers.
 */
export type CatalogProduct = {
  /** Fountain-pen facts, independent offerings, and model-owned options. */
  fountainPen?: FountainPenDetails;
  /** Material-specific nib specifications and offered widths/mounts/plating. */
  nib?: NibDetails;
  /** Converter references inferred only from known connector and length classes. */
  compatibleConverters?: Array<typeof schema.fountainPenConverter.$inferSelect>;
  /** Physical mechanisms operated by this actuator-role part. */
  actuatedMechanisms?: CatalogPenActuationPart[];
  /** Physical actuator-role parts that operate this mechanism product. */
  actuatingParts?: CatalogPenActuationPart[];
  /** Complete functional roles of a physical Pen part. */
  penPartRoles?: PenPartRole[];
  /** Standard Pen interchangeability; omitted for other product types. */
  interchangeableParts?: {
    /** Tip can be exchanged for another version without customization. */
    tip: boolean;
    /** Clip can be exchanged for another version without customization. */
    clip: boolean;
    /** Top cap can be exchanged for another version without customization. */
    topCap: boolean;
    /** Actuator can be exchanged for another version without customization. */
    actuator: boolean;
    /** Mechanism can be exchanged for another version without customization. */
    mechanism: boolean;
  };
  /** Searchable alternate product names. */
  aliases: string[];
  /**
   * Durable product review state.
   */
  approvalStatus: CatalogApprovalStatus;
  /**
   * Bearing model or designation, or `null` when unspecified.
   */
  bearing: string | null;
  /** Click count derived from the effective catalog layout. */
  clickCount: number | null;
  /** Stored button diameter and its entered unit. */
  buttonDiameter: DimensionMeasurement | null;
  /**
   * Compatible button identifier.
   */
  compatibleButtonId: number | null;
  /**
   * Compatible button name.
   */
  compatibleButtonName: string | null;
  /**
   * Whether the viewer may administer the record.
   */
  canAdminister: boolean;
  /**
   * Whether the viewer may edit the record.
   */
  canEdit: boolean;
  /**
   * Created timestamp.
   */
  createdAt: Date;
  /**
   * Product description, or `null` when absent.
   */
  description: string | null;
  /** Stored diameter and its entered unit. */
  diameter: DimensionMeasurement | null;
  /**
   * Configured finish choices with their colors and effects.
   */
  finishOptions: CatalogFinishOption[];
  /** Pen-part products that can be installed on this Pen. */
  compatibleParts: CatalogCompatiblePenPart[];
  /** Catalog Pens compatible with this refill model. */
  compatiblePens: CatalogCompatiblePen[];
  /** Refill groups and individual refills accepted by this Pen. */
  refillCompatibility: CatalogRefillCompatibilityTarget[];
  /**
   * Number of attached images.
   */
  imageCount: number;
  /**
   * Images ordered for display.
   */
  images: CatalogImage[];
  /** Exact catalog insert supplied with a slider; null means unnamed included insert when inserts are used. */
  includedInsert: CatalogIncludedComponent | null;
  /** Exact catalog plate supplied with a slider; null means unnamed included plates. */
  includedPlate: CatalogIncludedComponent | null;
  /**
   * Database identifier.
   */
  id: number;
  /** Stored length and its entered unit. */
  length: DimensionMeasurement | null;
  /**
   * Maker identifier.
   */
  makerId: number;
  /**
   * Maker name.
   */
  makerName: string;
  /** Stable public maker slug. */
  makerSlug: string;
  /** Canonical mechanism taxonomy identifier for mechanism-part products. */
  mechanismId?: number | null;
  /** Ordered external product links, including invalid links for authorized editors. */
  productLinks: ProductLink[];
  /**
   * Maker URL.
   */
  makerUrl: string | null;
  /** Slider-owned immutable layout, or null when an exact insert owns it. */
  magnetLayout: SliderMagnetLayout | null;
  /** Optional catalog-default magnet configuration. */
  magnetConfiguration?: SliderMagnetConfiguration | null;
  /** Whether the slider uses an insert, or `null` for other product types. */
  usesInserts: boolean | null;
  /**
   * Materials assigned to the product.
   */
  materials: ProductMaterialAssignment[];
  /**
   * Display name.
   */
  name: string;
  /** Stable maker model for refill products. */
  refillModel: string | null;
  /** Approved tip-and-ink offerings for refill products. */
  refillOfferings: CatalogRefillOffering[];
  /**
   * Owner Clerk user identifier.
   */
  ownerClerkId: string | null;
  /**
   * Whether the record is private.
   */
  isPrivate: boolean;
  /**
   * Whether staff forced the record private.
   */
  isAdminPrivate: boolean;
  /**
   * Whether the viewer owns the record.
   */
  isOwner?: boolean;
  /**
   * Product type identifier.
   */
  productTypeId: number;
  /**
   * Product type name.
   */
  productTypeName: string;
  /**
   * Product type slug.
   */
  productTypeSlug: CatalogProductType;
  /**
   * URL-safe identifier.
   */
  slug: string;
  /** Stored spin diameter and its entered unit. */
  spinDiameter: DimensionMeasurement | null;
  /** Stored thickness and its entered unit. */
  thickness: DimensionMeasurement | null;
  /** Stored thickness with button and its entered unit. */
  thicknessWithButton: DimensionMeasurement | null;
  /**
   * Updated timestamp.
   */
  updatedAt: Date;
  /** Stored weight and its entered unit. */
  weight: WeightMeasurement | null;
  /** Stored width and its entered unit. */
  width: DimensionMeasurement | null;
};

/** One ordered external link attached to a catalog product. */
export type ProductLink = {
  /** Database identifier. */
  id: number;
  /** Whether the link may be shown publicly. */
  isValid: boolean;
  /** Zero-based display position. */
  position: number;
  /** Normalized HTTP(S) URL. */
  url: string;
};

/** One refill offering shown on a public refill page. */
export type CatalogRefillOffering = {
  /** Database identifier. */
  id: number;
  /** Ink-color display name. */
  inkColor: string;
  /** Tip-size display value. */
  tipSize: string;
  /** Tip-style display name. */
  tipStyle: string;
};

/** One public Pen known to accept a refill. */
export type CatalogCompatiblePen = {
  /** Pen product identifier. */
  id: number;
  /** Pen display name. */
  name: string;
  /** Pen route slug. */
  slug: string;
};

/** One refill group or individual refill accepted by a Pen. */
export type CatalogRefillCompatibilityTarget = {
  /** Accepted refill group, or null for an individual refill. */
  targetGroupId: number | null;
  /** Accepted individual refill, or null for a refill group. */
  targetRefillProductId: number | null;
};

/** One Pen-part product that can be installed on a Pen. */
export type CatalogCompatiblePenPart = CatalogPenActuationPart & {
  /** Visible physical mechanisms this part operates. */
  actuatedMechanisms?: CatalogPenActuationPart[];
  /** Standard Pen must be customized to fit this part. */
  requiresCustomization?: boolean;
};

/** Non-recursive identity and roles of a physical association endpoint. */
type CatalogPenActuationPart = {
  /** Complete roles performed by this one physical part. */
  penPartRoles?: PenPartRole[];
  /** Database identifier. */
  id: number;
  /** Display name. */
  name: string;
  /** Product route slug. */
  slug: string;
  /** Human-readable part type. */
  productTypeName: string;
  /** Stable part type used to group compatible parts. */
  productTypeSlug: CatalogProductType;
};

/** Lookup data required by the structured Pens catalog admin editor. */
export type CatalogPensAdminOptions = {
  /** Existing direct Pen compatibility relationships. */
  compatibilityAssertions: Array<{
    /** Relationship identifier. */
    id: number;
    /** Pen accepting the refill or group. */
    penProductId: number;
    /** Accepted compatibility group. */
    targetGroupId: number | null;
    /** Accepted refill product. */
    targetRefillProductId: number | null;
  }>;
  /** Canonical concepts available for new compatibility groups. */
  compatibilityGroupConcepts: CatalogLookup[];
  /** Existing compatibility groups. */
  compatibilityGroups: CatalogLookup[];
  /** Existing direct refill-to-group memberships. */
  compatibilityMemberships: Array<{
    /** Compatibility group. */
    groupId: number;
    /** Membership identifier. */
    id: number;
    /** Refill assigned to the group. */
    refillProductId: number;
  }>;
  /** Refill ink colors. */
  inkColors: CatalogLookup[];
  /** Existing refill offerings. */
  offerings: Array<{
    /** Offering identifier. */
    id: number;
    /** Offering label. */
    name: string;
    /** Refill product owning the offering. */
    refillProductId: number;
  }>;
  /** Refill tip styles. */
  tipStyles: CatalogLookup[];
};

/**
 * Validated fields accepted when creating or updating a catalog product.
 */
export type ProductWriteInput = {
  /** Complete fountain-pen subtype replacement; omission on edit preserves facts. */
  fountainPen?: FountainPenWrite;
  /** Complete nib subtype replacement; omission on edit preserves specifications. */
  nib?: NibWrite;
  /** Complete forward relationship replacement; omission preserves existing links. */
  actuatedMechanismProductIds?: number[];
  /** Complete reverse relationship replacement on a physical mechanism. */
  actuatingPartProductIds?: number[];
  /** Complete reviewed role set; omission preserves existing assignments. */
  penPartRoles?: PenPartRole[];
  /** Selected parts explicitly acknowledged as customization exceptions. */
  customizationConfirmedPartProductIds?: number[];
  /** Replacement Pen facts; omission preserves existing reviewed answers. */
  interchangeableParts?: NonNullable<CatalogProduct["interchangeableParts"]>;
  /** Replacement searchable product aliases. */
  aliases?: string[];
  /** Complete replacement set of Pen-part products compatible with this Pen. */
  compatiblePartProductIds?: number[];
  /**
   * Authenticated actor.
   */
  actor: Actor;
  /**
   * Optional description.
   */
  description?: string | null;
  /**
   * Maker identifier.
   */
  makerId: number;
  /** Complete ordered replacement list of external product links. */
  productLinks?: string[];
  /**
   * Finish options.
   */
  finishOptions: ProductWriteFinishOption[];
  /**
   * Canonical general material and optional specific selections.
   */
  materialAssignments: MaterialCombination[];
  /** Slider-owned immutable layout, or null when an exact insert owns it. */
  magnetLayout?: SliderMagnetLayout | null;
  /** Optional catalog-default magnet configuration. */
  magnetConfiguration?: SliderMagnetConfiguration | null;
  /** Mechanism taxonomy identifier required by mechanism-part products. */
  mechanismId?: number | null;
  /** Exact catalog insert supplied with a slider; null means unnamed included insert when inserts are used. */
  includedInsertProductId?: number | null;
  /** Exact catalog plate supplied with a slider; null means unnamed included plates. */
  includedPlateProductId?: number | null;
  /**
   * Display name.
   */
  name: string;
  /**
   * Product type slug.
   */
  productTypeSlug: WritableCatalogProductType;
  /** Stable maker model required by refill products. */
  refillModel?: string | null;
  /** Complete replacement refill compatibility set for a Pen. */
  refillCompatibility?: CatalogRefillCompatibilityTarget[];
  /**
   * Administrative reason for the operation.
   */
  reason?: string;
  /**
   * URL-safe identifier.
   */
  slug: string;
  /**
   * Product measurements and compatibility fields.
   */
  specs: {
    /**
     * Bearing.
     */
    bearing?: string | null;
    /** Stored button diameter and its entered unit. */
    buttonDiameter?: DimensionMeasurement | null;
    /**
     * Compatible button identifier.
     */
    compatibleButtonId?: number | null;
    /** Stored diameter and its entered unit. */
    diameter?: DimensionMeasurement | null;
    /** Stored length and its entered unit. */
    length?: DimensionMeasurement | null;
    /** Whether a slider uses inserts to configure and hold magnets. */
    usesInserts?: boolean | null;
    /** Stored spin diameter and its entered unit. */
    spinDiameter?: DimensionMeasurement | null;
    /** Stored thickness and its entered unit. */
    thickness?: DimensionMeasurement | null;
    /** Stored thickness with button and its entered unit. */
    thicknessWithButton?: DimensionMeasurement | null;
    /** Stored weight and its entered unit. */
    weight?: WeightMeasurement | null;
    /** Stored width and its entered unit. */
    width?: DimensionMeasurement | null;
  };
};

/** Administrative writes for structured Pens catalog data. */
export type PensAdminWriteInput =
  | {
      /** Authenticated administrative actor. */
      actor: Actor;
      /** Mutation discriminator. */
      kind: "refill-tip-style";
      /** Human-readable tip style name. */
      name: string;
      /** Stable tip style slug. */
      slug: string;
    }
  | {
      /** Authenticated administrative actor. */
      actor: Actor;
      /** Mutation discriminator. */
      kind: "refill-ink-color";
      /** Human-readable ink color name. */
      name: string;
      /** Stable ink color slug. */
      slug: string;
    }
  | {
      /** Authenticated administrative actor. */
      actor: Actor;
      /** Canonical compatibility-group concept. */
      conceptId: number;
      /** Mutation discriminator. */
      kind: "compatibility-group";
    }
  | {
      /** Authenticated administrative actor. */
      actor: Actor;
      /** Ink color lookup. */
      inkColorId: number;
      /** Mutation discriminator. */
      kind: "refill-offering";
      /** Refill product that owns the offering. */
      refillProductId: number;
      /** Maker-stated tip size. */
      tipSize: string;
      /** Tip style lookup. */
      tipStyleId: number;
    }
  | {
      /** Authenticated administrative actor. */
      actor: Actor;
      /** Identifier classification. */
      identifierKind: "maker-code" | "sku";
      /** Mutation discriminator. */
      kind: "offering-identifier";
      /** Maker that owns the identifier. */
      makerId: number;
      /** Refill offering. */
      offeringId: number;
      /** Identifier as published by the source. */
      sourceValue: string;
    }
  | {
      /** Authenticated administrative actor. */
      actor: Actor;
      /** Compatibility group. */
      groupId: number;
      /** Mutation discriminator. */
      kind: "compatibility-membership";
      /** Refill assigned to the group. */
      refillProductId: number;
    }
  | {
      /** Authenticated administrative actor. */
      actor: Actor;
      /** Existing membership to remove. */
      membershipId: number;
      /** Mutation discriminator. */
      kind: "compatibility-membership-remove";
      /** Refill that owns the membership. */
      refillProductId: number;
    };

/**
 * Catalog reads and audited mutations exposed to application callers.
 */
export type CatalogService = {
  /** Reads canonical filling, fit, nib, and plating form references.
   * @returns Shared fountain-pen and nib reference lists.
   * @rejects When reference data cannot be queried.
   */
  listFountainPenOptions(): Promise<FountainPenOptions>;
  /**
   * Appends one validated structured Pens catalog record.
   *
   * @param input - Structured Pens mutation and authenticated actor.
   * @returns The created or updated record identifier.
   */
  authorPensCatalog(input: PensAdminWriteInput): Promise<{
    /** Created or updated record identifier. */
    id: number;
  }>;
  /**
   * Lists lookups available to the Pens admin editor.
   *
   * @param actor - Authenticated catalog manager.
   * @returns Pens administration lookups.
   */
  listPensAdminOptions(actor: Actor): Promise<CatalogPensAdminOptions>;
  /**
   * Creates an audited maker-scoped alias for a registered catalog concept.
   *
   * @param input - Alias label, maker, canonical concept, preference, and actor.
   * @returns The created alias.
   */
  createTerminologyAlias(input: {
    /** Authenticated catalog manager. */
    actor: Actor;
    /** Registered product-type key. */
    canonicalKey: CatalogProductType;
    /** Registered canonical namespace. */
    canonicalNamespace: CatalogTerminologyNamespace;
    /** Whether the alias is the maker's preferred display term. */
    isPreferred: boolean;
    /** Non-localized display label. */
    label: string;
    /** Maker identifier scoping the alias. */
    makerId: number;
  }): Promise<CatalogTerminologyAlias>;
  /**
   * Attaches images.
   *
   * @param input - Target, uploaded files, and authenticated actor.
   * @returns Completion after the images are attached.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  attachImages(input: {
    /**
     * Image-owning catalog entity.
     */
    target: UploadTarget;
    /** Optional alloy or grade scope for material targets only. */
    materialSpecificId?: number | null;
    /**
     * Uploaded image files.
     */
    files: UploadedFile[];
    /**
     * Authenticated actor.
     */
    actor: UploadActor;
    /**
     * Administrative reason for the operation.
     */
    reason?: string;
  }): Promise<void>;
  /**
   * Selects collection cover.
   *
   * @param input - Collection, selected image, and authenticated actor.
   * @returns Completion after the cover selection is stored.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  selectCollectionCover(input: {
    /**
     * Collection identifier.
     */
    collectionId: number;
    /**
     * Image identifier.
     */
    imageId: number | null;
    /**
     * Authenticated actor.
     */
    actor: UploadActor;
    /**
     * Administrative reason for the operation.
     */
    reason?: string;
  }): Promise<void>;
  /**
   * Creates color.
   *
   * @param input - Color name, slug, hex value, and authenticated actor.
   * @returns Created color.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  createColor(input: {
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /**
     * Hexadecimal color value.
     */
    hex: string;
    /**
     * Display name; omit it to keep the saved one.
     */
    name: string;
    /**
     * URL-safe identifier.
     */
    slug: string;
  }): Promise<CatalogColor>;
  /**
   * Creates finish.
   *
   * @param input - Finish name, slug, and authenticated actor.
   * @returns Created finish.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  createFinish(input: {
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /**
     * Display name; omit it to keep the saved one.
     */
    name: string;
    /**
     * URL-safe identifier.
     */
    slug: string;
  }): Promise<CatalogLookup>;
  /**
   * Creates maker, looking up its address first when one is given.
   *
   * @param input - Maker name, optional root URL and address, and authenticated actor.
   * @returns Created maker with the looked-up place.
   * @rejects When validation, authorization, the address lookup (`web.admin.makers.locationNotFound` or `locationUnavailable`), persistence, auditing, or operation logging fails.
   */
  createMaker(input: {
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /** Optional public address; omitted or all-blank stores no location. */
    address?: MakerAddress;
    /** Optional Markdown profile description. */
    description?: string | null;
    /** Websites and social links in display order. @default [] */
    links?: readonly MakerLink[];
    /** Language for the looked-up place name. @default "en-US" */
    locale?: string;
    /**
     * Display name; omit it to keep the saved one.
     */
    name: string;
    /** Phone number as typed; the address country fills in a missing country code. */
    phone?: string | null;
    /**
     * Root URL.
     */
    rootUrl: string | null;
  }): Promise<SavedCatalogMaker>;
  /**
   * Creates material.
   *
   * @param input - Material name, optional description, and authenticated actor.
   * @returns Created material.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  createMaterial(input: {
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /** Optional Markdown description. */
    description?: string | null;
    /**
     * Display name; omit it to keep the saved one.
     */
    name: string;
  }): Promise<AdminMaterial>;
  /**
   * Creates or edits an alloy or grade without changing its parent.
   *
   * @param input - Parent, optional existing specific, content, and administrator.
   * @returns Canonical alloy or grade.
   * @rejects When permissions, parent ownership, names, slugs, or persistence fail.
   */
  saveMaterialSpecific(input: {
    /** Authenticated administrator. */
    actor: Actor;
    /** Immutable general material context. */
    materialId: number;
    /** Existing specific, omitted when creating. */
    specificId?: number;
    /** Canonical display name. */
    name: string;
    /** Optional Markdown description. */
    description?: string | null;
    /** Whether the user confirmed replacing the stable slug. */
    updateSlug?: boolean;
  }): Promise<MaterialSpecific>;
  /**
   * Moves an image to another scope under the same general material.
   *
   * @param input - Image, destination scope, and administrator.
   * @returns Completion after the audited scope move.
   * @rejects When ownership, destination duplication, auditing, or persistence fails.
   */
  moveMaterialImage(input: {
    /** Authenticated administrator. */
    actor: Actor;
    /** General material identifier retained by the move. */
    materialId: number;
    /** Image to move. */
    imageId: number;
    /** Destination alloy or grade, or null for General. */
    materialSpecificId: number | null;
  }): Promise<void>;
  /**
   * Reorders all active images within one exact scope.
   *
   * @param input - General material, optional scope, complete image order, and administrator.
   * @returns Completion after the audited order update.
   * @rejects When ownership, scope membership, auditing, or persistence fails.
   */
  reorderMaterialImages(input: {
    /** Authenticated administrator. */
    actor: Actor;
    /** General material context. */
    materialId: number;
    /** Alloy or grade, or null for General. */
    materialSpecificId: number | null;
    /** Complete ordered list of active images in that scope. */
    imageIds: number[];
  }): Promise<void>;
  /**
   * Lists canonical specifics for product and collection selectors.
   *
   * @returns Name-sorted specifics with their immutable parent identifiers.
   * @rejects When the database query fails.
   */
  listMaterialSpecifics(): Promise<MaterialSpecific[]>;
  /**
   * Creates pattern.
   *
   * @param input - Pattern name, slug, and authenticated actor.
   * @returns Created pattern.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  createPattern(input: {
    /** Authenticated actor. */
    actor: Actor;
    /** Display name. */
    name: string;
    /** URL-safe identifier. */
    slug: string;
  }): Promise<CatalogLookup>;
  /**
   * Creates product.
   *
   * @param input - Product fields, finish options, and authenticated actor.
   * @returns Created product.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  createProduct(input: ProductWriteInput): Promise<CatalogProduct>;
  /**
   * Creates a reusable slider magnet preset.
   *
   * @param input - Authorized name, layout, and configuration.
   * @returns Created preset.
   */
  createSliderMagnetPreset(input: {
    /** Authenticated administrator. */
    actor: Actor;
    /** Snapshot copied when applied. */
    configuration: SliderMagnetConfiguration;
    /** Required physical layout. */
    magnetLayout: SliderMagnetLayout;
    /** Preset display name. */
    name: string;
  }): Promise<SliderMagnetPreset>;
  /**
   * Permanently deletes an unreferenced product with transactional audit and storage cleanup.
   *
   * @param input - Confirmed owner or staff deletion with a reason for staff intervention.
   * @returns Whether deletion committed; `false` means the product is still referenced.
   * @rejects When confirmation, authorization, validation, persistence, or auditing fails.
   */
  deleteProduct(input: {
    /** Authenticated actor requesting deletion. */
    actor: Actor;
    /** Explicit acknowledgement of permanent deletion. */
    confirmed: boolean;
    /** Catalog product being deleted. */
    productId: number;
    /** Required nonblank reason for cross-owner deletion. */
    reason?: string;
  }): Promise<boolean>;
  /**
   * Deletes a reusable slider magnet preset.
   *
   * @param input - Authorized preset identifier.
   * @returns Completion after deletion.
   */
  deleteSliderMagnetPreset(input: {
    /** Authenticated administrator. */
    actor: Actor;
    /** Preset identifier. */
    presetId: number;
  }): Promise<void>;
  /**
   * Applies one authorized product approval transition.
   *
   * @param input - Product decision, actor, and nonblank reason.
   * @returns The resulting approval state, and the owner it notified.
   * @rejects When authorization, validation, lookup, persistence, or auditing fails.
   */
  decideProductApproval(input: {
    /** Requested approval transition. */
    action: CatalogApprovalAction;
    /** Staff actor making the decision. */
    actor: Actor;
    /** Product receiving the decision. */
    productId: number;
    /** Nonblank reason for the decision. */
    reason: string;
  }): Promise<ApprovalDecisionResult>;
  /**
   * Returns product.
   *
   * @param productTypeSlug - Product type slug.
   * @param productSlug - Product slug.
   * @param viewer - Optional catalog viewer.
   * @returns Matching product, when available.
   * @rejects When product data cannot be queried.
   */
  getProduct(
    productTypeSlug: string,
    productSlug: string,
    viewer?: CatalogViewer,
  ): Promise<CatalogProduct | null>;
  /**
   * Searches approved public products and the viewer's own products, including pending and private ones.
   *
   * @param input - Search input.
   * @param input.query - User query; shorter than 2 characters matches nothing.
   * @param input.productTypeSlug - Optional product type filter.
   * @param input.page - One-based page number.
   * @param input.viewer - Signed-in viewer.
   * @returns Ranked page of matching products.
   * @rejects When product data cannot be queried.
   */
  searchProducts(input: {
    /** User query; shorter than 2 characters matches nothing. */
    query: string;
    /** Optional product type filter. */
    productTypeSlug?: string;
    /** One-based page number. */
    page?: number;
    /** Signed-in viewer. */
    viewer: CatalogViewer;
  }): Promise<CatalogProductSearchPage>;
  /**
   * Returns one public maker profile and its public catalog content.
   *
   * @param slug - Stable maker slug.
   * @returns The matching public maker detail, or `null` when absent.
   * @rejects When maker or catalog data cannot be queried.
   */
  getPublicMakerDetail(slug: string): Promise<PublicMakerDetail | null>;
  /**
   * Returns one maker profile to an authorized product manager.
   *
   * @param input - Maker identifier and authenticated administrator.
   * @returns The matching maker, or `null` when it does not exist.
   * @rejects When authorization or persistence fails.
   */
  getMakerForAdmin(input: {
    /** Authenticated administrator. */
    actor: Actor;
    /** Maker identifier. */
    makerId: number;
  }): Promise<CatalogMaker | null>;
  /**
   * Lists color effects.
   *
   * @returns Matching color effects.
   * @rejects When the database query or operation logging fails.
   */
  listColorEffects(): Promise<CatalogLookup[]>;
  /**
   * Lists colors.
   *
   * @returns Matching colors.
   * @rejects When the database query or operation logging fails.
   */
  listColors(): Promise<CatalogColor[]>;
  /**
   * Lists finishes.
   *
   * @returns Matching finishes.
   * @rejects When the database query or operation logging fails.
   */
  listFinishes(): Promise<CatalogLookup[]>;
  /**
   * Lists makers.
   *
   * @returns Matching makers.
   * @rejects When the database query fails.
   */
  listMakers(): Promise<CatalogMaker[]>;
  /**
   * Lists public maker directory summaries with database-aggregated counts.
   *
   * @returns Name-sorted maker summaries.
   * @rejects When the database query fails.
   */
  listPublicMakers(): Promise<PublicMakerSummary[]>;
  /**
   * Lists located makers for the public maker map.
   *
   * @returns Name-sorted pins with rounded coordinates.
   * @rejects When the database query fails.
   */
  listPublicMakerPins(): Promise<PublicMakerPin[]>;
  /**
   * Lists maker profiles for an authorized product manager.
   *
   * @param actor - Authenticated administrator.
   * @returns Name-sorted maker profiles.
   * @rejects When authorization or persistence fails.
   */
  listMakersForAdmin(actor: Actor): Promise<CatalogMaker[]>;
  /**
   * Lists materials.
   *
   * @returns Matching materials.
   * @rejects When the database query fails.
   */
  listMaterials(): Promise<
    Array<{
      /**
       * Database identifier.
       */
      id: number;
      /**
       * Display name.
       */
      name: string;
      /**
       * URL-safe identifier.
       */
      slug: string;
    }>
  >;
  /**
   * Lists all materials with public product and directly assigned collection-item counts.
   *
   * @returns Name-sorted public material summaries.
   * @rejects When material, image, or count queries fail.
   */
  listPublicMaterials(): Promise<PublicMaterialSummary[]>;
  /**
   * Loads one material and its publicly visible related catalog records.
   *
   * @param materialSlug - Stable material route slug.
   * @param materialSpecificSlug - Optional exact child slug, resolved within the material.
   * @returns Public material detail, or `null` when the slug is unknown.
   * @rejects When material or related catalog queries fail.
   */
  getPublicMaterial(
    materialSlug: string,
    materialSpecificSlug?: string,
  ): Promise<PublicMaterial | null>;
  /**
   * Lists material content for product administrators.
   *
   * @param actor - Administrator requesting material content.
   * @returns Materials without image payloads.
   * @rejects When authorization or persistence fails.
   */
  listAdminMaterials(actor: Actor): Promise<AdminMaterialSummary[]>;
  /**
   * Loads one material for product administration.
   *
   * @param materialId - Material identifier.
   * @param actor - Administrator requesting material content.
   * @returns Matching material, or `null` when no row exists.
   * @rejects When authorization or persistence fails.
   */
  getAdminMaterial(
    materialId: number,
    actor: Actor,
  ): Promise<AdminMaterial | null>;
  /**
   * Updates editable material content while preserving its stable slug.
   *
   * @param input - Material identifier, replacement content, and administrator.
   * @returns Updated material with images.
   * @rejects When authorization, validation, persistence, auditing, or logging fails.
   */
  updateMaterial(input: {
    /** Authenticated administrator. */
    actor: Actor;
    /** Optional Markdown description. */
    description: string | null;
    /** Material identifier. */
    materialId: number;
    /** Replacement display name. */
    name: string;
    /** Whether the user confirmed replacing the stable slug. */
    updateSlug?: boolean;
  }): Promise<AdminMaterial>;
  /**
   * Changes whether a product type belongs in Parts and Accessories.
   *
   * @param input - Product type, desired classification, and administrator.
   * @returns Updated product-type summary.
   * @rejects When authorization, persistence, auditing, or logging fails.
   */
  setProductTypePartOrAccessory(input: {
    /** Authenticated administrator. */
    actor: Actor;
    /** Desired Parts and Accessories classification. */
    isPartOrAccessory: boolean;
    /** Product-type identifier. */
    productTypeId: number;
  }): Promise<CatalogProductTypeSummary>;
  /**
   * Updates a reusable slider magnet preset.
   *
   * @param input - Authorized replacement preset fields.
   * @returns Updated preset.
   */
  updateSliderMagnetPreset(input: {
    /** Authenticated administrator. */
    actor: Actor;
    /** Replacement snapshot. */
    configuration: SliderMagnetConfiguration;
    /** Replacement physical layout. */
    magnetLayout: SliderMagnetLayout;
    /** Replacement display name. */
    name: string;
    /** Preset identifier. */
    presetId: number;
  }): Promise<SliderMagnetPreset>;
  /**
   * Lists patterns.
   *
   * @returns Matching patterns.
   * @rejects When the database query or operation logging fails.
   */
  listPatterns(): Promise<CatalogLookup[]>;
  /**
   * Lists canonical Pen mechanism types.
   *
   * @returns Matching mechanism lookups.
   * @rejects When the database query or operation logging fails.
   */
  listMechanisms(): Promise<CatalogLookup[]>;
  /**
   * Lists canonical refill compatibility groups.
   *
   * @returns Matching compatibility-group lookups.
   */
  listRefillCompatibilityGroups(): Promise<CatalogLookup[]>;
  /**
   * Lists maker-scoped terminology aliases ordered by label.
   *
   * @returns Registered terminology aliases.
   */
  listTerminologyAliases(): Promise<CatalogTerminologyAlias[]>;
  /**
   * Lists products.
   *
   * @param productTypeSlug - Product type slug.
   * @param viewer - Optional catalog viewer.
   * @returns Matching products.
   * @rejects When product data cannot be queried.
   */
  listProducts(
    productTypeSlug?: string,
    viewer?: CatalogViewer,
  ): Promise<CatalogProduct[]>;
  /**
   * Lists exact public catalog-product counts for primary product types.
   *
   * @returns Count-descending product-type Trends with stable identifiers.
   * @rejects When the database query fails.
   */
  listPublicProductTypeTrends(): Promise<PublicProductTypeTrend[]>;
  /**
   * Lists reusable slider magnet presets by name.
   *
   * @returns Ordered reusable presets.
   */
  listSliderMagnetPresets(): Promise<SliderMagnetPreset[]>;
  /**
   * Lists product types.
   *
   * @returns Matching product types.
   * @rejects When the database query fails.
   */
  listProductTypes(): Promise<CatalogProductTypeSummary[]>;
  /**
   * Lists product types and their effective public Trends inclusion state.
   *
   * @returns Product types ordered by name; primary types are always included.
   * @rejects When the database query fails.
   */
  listTrendsProductTypeConfigurations(): Promise<
    TrendsProductTypeConfiguration[]
  >;
  /**
   * Changes whether a secondary product type appears in public Trends.
   *
   * @param input - Product type, desired inclusion state, and administrator.
   * @returns Updated Trends configuration.
   * @rejects When authorization, validation, persistence, auditing, or logging fails.
   */
  setProductTypeTrendsInclusion(input: {
    /** Authenticated administrator. */
    actor: Actor;
    /** Desired public Trends inclusion state. */
    includeInTrends: boolean;
    /** Product-type identifier. */
    productTypeId: number;
  }): Promise<TrendsProductTypeConfiguration>;
  /**
   * Lists slugs.
   *
   * @param productTypeSlug - Product type slug.
   * @param exceptProductId - Except product identifier.
   * @returns Matching slugs.
   * @rejects When the database query fails.
   */
  listSlugs(
    productTypeSlug: string,
    exceptProductId?: number,
  ): Promise<string[]>;
  /**
   * Finds visible products of the same type and maker whose names share most words with a proposed name.
   *
   * @param input - Proposed name, product type, maker, product to skip, and viewer.
   * @returns Up to five likely duplicates, best match first.
   * @rejects When the database query fails.
   */
  findSimilarProducts(input: SimilarProductsInput): Promise<SimilarProduct[]>;
  /**
   * Counts the products a user has created since a time.
   *
   * @param clerkId - Owner's Clerk user ID.
   * @param since - Earliest creation time to count.
   * @returns Number of products.
   * @rejects When the database query fails.
   */
  countProductsCreatedSince(clerkId: string, since: Date): Promise<number>;
  /**
   * Lists image trash.
   *
   * @param input - Actor whose visible deleted images should be listed.
   * @returns Matching image trash.
   * @rejects When the database query fails.
   */
  listImageTrash(input: {
    /**
     * Authenticated actor.
     */
    actor: Actor;
  }): Promise<CatalogImageTrashItem[]>;
  /**
   * Restores image.
   *
   * @param input - Actor, deleted image, target type, and optional moderation reason.
   * @returns Completion after the image is restored.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  restoreImage(input: {
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /**
     * Image identifier.
     */
    imageId: number;
    /**
     * Administrative reason for the operation.
     */
    reason?: string;
    /**
     * Target type.
     */
    targetType: CatalogImageTargetType;
  }): Promise<void>;
  /**
   * Soft-deletes image.
   *
   * @param input - Actor, image, target type, and optional moderation reason.
   * @returns Completion after the image is moved to trash.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  softDeleteImage(input: {
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /**
     * Image identifier.
     */
    imageId: number;
    /**
     * Administrative reason for the operation.
     */
    reason?: string;
    /**
     * Target type.
     */
    targetType: CatalogImageTargetType;
  }): Promise<void>;
  /**
   * Sets product visibility.
   *
   * @param input - Product visibility update and actor context.
   * @returns Completion after product visibility is stored.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  setVisibility(input: {
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /**
     * Whether the record is private.
     */
    isPrivate: boolean;
    /**
     * Product identifier.
     */
    productId: number;
    /**
     * Administrative reason for the operation.
     */
    reason?: string;
  }): Promise<void>;
  /**
   * Sets product link validity.
   *
   * @param input - Product, validity decision, actor, and optional moderation reason.
   * @returns Completion after URL validity is stored.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  setProductLinkValidity(input: {
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /**
     * Whether the product link is considered valid.
     */
    isValid: boolean;
    /** Product-link identifier. */
    linkId: number;
    /**
     * Product identifier.
     */
    productId: number;
    /**
     * Administrative reason for the operation.
     */
    reason?: string;
  }): Promise<void>;
  /**
   * Updates mutable maker profile fields without changing its stable slug.
   *
   * Looks up the address only when it changed, and writes it with its
   * coordinates; an unchanged address leaves the stored location alone.
   *
   * @param input - Maker fields and authenticated administrator.
   * @returns The updated maker profile with the looked-up place.
   * @rejects When authorization, the address lookup (`web.admin.makers.locationNotFound` or `locationUnavailable`), a concurrent address change (`web.admin.makers.locationConflict`), conflicts, persistence, auditing, or operation logging fails.
   */
  updateMaker(input: {
    /** Authenticated administrator. */
    actor: Actor;
    /** Public address; omit it to keep the stored location. */
    address?: MakerAddress;
    /** Optional Markdown profile description. */
    description: string | null;
    /** Websites and social links in display order; omit them to keep the stored list. */
    links?: readonly MakerLink[];
    /** Language for the looked-up place name. @default "en-US" */
    locale?: string;
    /** Maker identifier. */
    makerId: number;
    /** Display name. */
    name: string;
    /** Phone number as typed, null to clear it, or omitted to keep it. */
    phone?: string | null;
    /** Optional external website root URL. */
    rootUrl: string | null;
  }): Promise<SavedCatalogMaker>;
  /**
   * Updates product.
   *
   * @param input - Product identifier and replacement catalog fields.
   * @returns Updated product.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  updateProduct(
    input: ProductWriteInput & {
      /**
       * Product identifier.
       */
      productId: number;
    },
  ): Promise<CatalogProduct>;
};

/**
 * Owned collection item with its product snapshot and visibility state.
 */
/** Reason code recorded when an item enters a collection. */
export type OwnershipEntryReason =
  (typeof schema.ownershipEntryReasons)[number];

/** Reason code recorded when an item leaves a collection. */
export type OwnershipExitReason = (typeof schema.ownershipExitReasons)[number];

/** One effective ownership interval and its Pocket Trash recording times. */
export type CollectionItemOwnershipPeriod = {
  /** Paid price for this period, when visible to the viewer. */
  pricePaid?: MoneyValue & {
    /** Saved paid-price visibility. */ isPublic: boolean;
  };
  /** Always-private sold price for this period. */
  priceSold?: MoneyValue;

  /** Stable ownership-period identifier. */
  id: number;
  /** Effective acquisition date, formatted as YYYY-MM-DD. */
  effectiveStartDate: string;
  /** Effective departure date, formatted as YYYY-MM-DD. */
  effectiveEndDate: string | null;
  /** Why the item entered the collection. */
  entryReason: OwnershipEntryReason;
  /** When the departure was recorded. */
  endedRecordedAt: Date | null;
  /** Why the item left the collection. */
  exitReason: OwnershipExitReason | null;
  /** Whether the acquisition date was imputed from Pocket Trash entry time. */
  startDateImputed: boolean;
  /** When the acquisition was recorded. */
  startedRecordedAt: Date;
  /** When the period was most recently corrected. */
  updatedAt: Date;
};

/** Editable lifecycle state for one existing or newly reacquired item period. */
export type CollectionItemOwnershipWrite = {
  /** Effective acquisition date, or null when it is unknown. */
  effectiveStartDate: string | null;
  /** Effective departure date, or null while ownership remains active. */
  effectiveEndDate: string | null;
  /** Why the item entered the collection. */
  entryReason: OwnershipEntryReason;
  /** Why the item left the collection; required with a departure date. */
  exitReason: OwnershipExitReason | null;
  /** Existing period to correct, or null to open a reacquisition period. */
  periodId: number | null;
};

/** Initial lifecycle fields recorded when a physical item enters a collection. */
export type CollectionItemOwnershipStart = Pick<
  CollectionItemOwnershipWrite,
  "effectiveStartDate" | "entryReason"
>;

export { normalizeCollectionName };

/** One saved, visibility-scoped Markdown note in its independently ordered group. */
export type CollectionItemNote = {
  /** Stable note identifier. */
  id: string;
  /** Trimmed user-visible name, unique after collection-name normalization. */
  name: string;
  /** Trimmed Markdown body, visible only in authorized projections. */
  content: string;
  /** Saved public designation, retained while parent visibility blocks publication. */
  isPublic: boolean;
  /** Contiguous zero-based position within the note's visibility group. */
  position: number;
};
/** A note replacement submitted with the caller's item transaction. */
export type CollectionItemNoteWrite = Omit<
  CollectionItemNote,
  "id" | "position"
> & {
  /** Final requested position after scope changes and any subsequent manual ordering. */
  position: number;
  /** Existing or client-generated identifier; omitted identifiers are generated on save. */
  id?: string;
};

/** An exact non-negative amount in the persisted currency's minor units. */
export type MoneyValue = {
  /** Integer amount in minor units, including zero. */
  amountMinor: number;
  /** Supported ISO currency code, retained independently of preference changes. */
  currencyCode: string;
};
/** Metadata visible to an owner or already redacted for another viewer. */
export type CollectionItemMetadata = {
  /** Notes already redacted and ordered for this viewer. */
  notes?: CollectionItemNote[];
  /** Independently selected status scopes. */
  statuses: CollectionItemStatusState;
  /** Paid price, when visible to this viewer. */
  pricePaid?: MoneyValue & {
    /** Saved paid-price visibility. */ isPublic: boolean;
  };
  /** Sale price, available only to the owner. */
  priceSold?: MoneyValue;
};

/** Current structured status assigned independently to each visibility scope. */
export type CollectionItemStatus =
  (typeof schema.collectionItemStatuses)[number];
/** Independently saved public and private status selections. */
export type CollectionItemStatusState = {
  /** Public assignments, subject to parent visibility. */
  public: CollectionItemStatus[];
  /** Private assignments visible only to the item owner. */
  private: CollectionItemStatus[];
};
/** Owner-managed metadata; omission preserves all saved assignments. */
export type CollectionItemMetadataWrite = {
  /** Replacement notes; omission preserves them and an empty array deletes all. */
  notes?: CollectionItemNoteWrite[];
  /** Replacement paid price for the selected ownership period; omit to clear. */
  pricePaid?: MoneyValue & {
    /** Saved paid-price visibility. */ isPublic: boolean;
  };
  /** Replacement sold price for the selected sale period; omit to clear. */
  priceSold?: MoneyValue;

  /** Independent selections for both scopes. */
  statuses: CollectionItemStatusState;
  /** Explicit effective sale date when Sold becomes selected. */
  saleDate?: string;
};

/** One physical owned part operating one installed physical mechanism. */
export type InstalledPenActuation = {
  /** Installed actuator-role owned item, also a clip when it has both roles. */
  actuatorCollectionItemId: number;
  /** Installed physical mechanism owned item. */
  mechanismCollectionItemId: number;
  /** Owner previously confirmed a pairing absent from catalog associations. */
  requiresCustomization: boolean;
};

/** Complete authored owned pairing and its explicit customization acknowledgment. */
export type InstalledPenActuationInput = Omit<
  InstalledPenActuation,
  "requiresCustomization"
> & {
  /** Explicit acknowledgment for a new unrecorded physical pairing. */
  customizationConfirmed?: boolean;
};

/** Owned collection item with its product snapshot and visibility state. */
export type UserCollectionItem = {
  /** Owned fountain-pen section, finial, and explicit installed-nib state. */
  fountainPen?: FountainPenItemDetails;
  /** Owned nib width, component materials, and actual plating snapshot. */
  nib?: NibItemDetails;
  /** Relationships between the physical installed mechanisms and actuating parts. */
  installedPenActuations?: InstalledPenActuation[];
  /** Functional roles of the source physical Pen-part product. */
  penPartRoles?: PenPartRole[];
  /** Already-redacted metadata for the current viewer. */
  metadata?: CollectionItemMetadata;
  /** Whether the owner still has the item; owner reads always set it. */
  currentlyOwned?: boolean;
  /** Durable administrative review state, independent of privacy. */
  approvalStatus: CatalogApprovalStatus;
  /**
   * Effective bearing after applying the collection-item override.
   */
  bearing: string | null;
  /**
   * Bearing override.
   */
  bearingOverride: string | null;
  /**
   * Whether the viewer may administer the record.
   */
  canAdminister: boolean;
  /**
   * Whether the viewer may edit the record.
   */
  canEdit: boolean;
  /** Exact spinner-button product included with the source spinner. */
  compatibleButtonId: number | null;
  /** Display name of the included spinner button, when present. */
  compatibleButtonName: string | null;
  /**
   * Collection is private.
   */
  collectionIsPrivate: boolean;
  /**
   * Collection identifier.
   */
  collectionId: number;
  /**
   * Collection name.
   */
  collectionName: string;
  /**
   * Collection item identifier.
   */
  collectionItemId: number;
  /** Same-owner physical Pen parts installed on this item. */
  installedPenPartCollectionItemIds?: number[];
  /** Owned installations explicitly confirmed as customization exceptions. */
  customizedPenPartCollectionItemIds?: number[];
  /**
   * Display name.
   */
  displayName: string;
  /**
   * Effective description after applying the collection-item override.
   */
  description: string | null;
  /**
   * Description override.
   */
  descriptionOverride: string | null;
  /**
   * Finish option.
   */
  finishOption: CatalogFinishOption | null;
  /**
   * Number of attached images.
   */
  imageCount: number;
  /**
   * Images ordered for display.
   */
  images: CatalogImage[];
  /** Live exact insert supplied with the source slider. */
  includedInsert: CatalogIncludedComponent | null;
  /** Live exact plate supplied with the source slider. */
  includedPlate: CatalogIncludedComponent | null;
  /**
   * Whether the record is private.
   */
  isPrivate: boolean;
  /** Saved owner/staff preference restored after the item is detached. */
  savedIsPrivate?: boolean;
  /**
   * Whether staff forced the record private.
   */
  isAdminPrivate: boolean;
  /**
   * Whether the viewer owns the record.
   */
  isOwner?: boolean;
  /**
   * Installed button identifier.
   */
  installedButtonId: number | null;
  /** Whether an installed button exists but is unavailable to this viewer. */
  installedButtonUnavailable?: boolean;
  /** Effective physical or catalog-derived setup for an owned slider. */
  effectiveSliderSetup: EffectiveSliderSetup | null;
  /** Installed slider insert collection-item identifier. */
  installedInsertId: number | null;
  /** Whether an installed insert exists but is unavailable to this viewer. */
  installedInsertUnavailable?: boolean;
  /** Parent assembly item whose privacy currently controls this component. */
  privacyInheritedFromItemId?: number | null;
  /** Slider collection-item identifier that currently hosts this component. */
  installedOnSliderId: number | null;
  /** Installed slider plate collection-item identifier. */
  installedPlateId: number | null;
  /** Whether an installed plate exists but is unavailable to this viewer. */
  installedPlateUnavailable?: boolean;
  /** Installed refill offering, when a known offering is selected. */
  installedRefillOfferingId?: number | null;
  /** Installed refill model, when selected. */
  installedRefillProductId?: number | null;
  /** Durable magnet snapshot recorded on an owned slider. */
  magnetConfiguration?: SliderMagnetConfiguration | null;
  /**
   * Maker identifier.
   */
  makerId: number;
  /**
   * Maker name.
   */
  makerName: string;
  /** Stable public maker slug. */
  makerSlug: string;
  /**
   * Maker URL.
   */
  makerUrl: string | null;
  /** Canonical material snapshot retained independently of current product offers. */
  materials: ProductMaterialComponent[];
  /**
   * Display name.
   */
  name: string;
  /**
   * Owner Clerk user identifier.
   */
  ownerClerkId: string;
  /**
   * Owner username.
   */
  ownerUsername: string | null;
  /** Selected Clerk picture URL; null when the owner has no public picture. */
  ownerImageUrl: string | null;
  /** Whether public surfaces may identify the item's owner. */
  ownerIsProfilePublic: boolean;
  /**
   * Owner database user identifier.
   */
  ownerUserId: number;
  /** Ownership periods ordered from earliest to latest. */
  ownershipPeriods?: CollectionItemOwnershipPeriod[];
  /**
   * Product identifier.
   */
  productId: number;
  /**
   * Product slug.
   */
  productSlug: string;
  /**
   * Product type identifier.
   */
  productTypeId: number;
  /**
   * Product type name.
   */
  productTypeName: string;
  /**
   * Product type slug.
   */
  productTypeSlug: CatalogProductType;
  /** Optional maker serial recorded for this owned item. */
  serialNumber?: string | null;
  /**
   * Source product finish option identifier.
   */
  sourceProductFinishOptionId: number | null;
  /**
   * Product images.
   */
  productImages: CatalogImage[];
};

/** Public collection item with its internal Clerk identifier removed. */
export type PublicUserCollectionItem = Omit<UserCollectionItem, "ownerClerkId">;

/**
 * Public owner identity and aggregate collection counts.
 */
export type PublicCollectionOwner = {
  /** Selected Clerk picture URL; null when the owner has no public picture. */
  imageUrl: string | null;
  /** Whether public surfaces may identify the owner. */
  isProfilePublic: boolean;
  /**
   * Visible collections owned by the user.
   */
  collections: UserCollectionSummary[];
  /**
   * Number of visible collection items.
   */
  itemCount: number;
  /**
   * Visible collection items owned by the user.
   */
  items: UserCollectionItem[];
  /** Whether the owner publishes privacy-filtered personal Trends. */
  publishTrends: boolean;
  /**
   * User identifier.
   */
  userId: number;
  /**
   * Username.
   */
  username: string | null;
};

/**
 * Collection metadata and counts visible to the current viewer.
 */
export type UserCollectionSummary = {
  /**
   * Whether the viewer may administer the record.
   */
  canAdminister?: boolean;
  /**
   * Whether the viewer may edit the record.
   */
  canEdit?: boolean;
  /**
   * Cover image.
   */
  coverImage: CatalogImage | null;
  /**
   * Cover images.
   */
  coverImages: CatalogImage[];
  /**
   * Created timestamp.
   */
  createdAt: Date;
  /**
   * Optional description.
   */
  description: string | null;
  /**
   * Database identifier.
   */
  id: number;
  /**
   * Whether staff forced the record private.
   */
  isAdminPrivate: boolean;
  /**
   * Whether the viewer owns the record.
   */
  isOwner?: boolean;
  /**
   * Whether the record is private.
   */
  isPrivate: boolean;
  /**
   * Number of visible collection items.
   */
  itemCount: number;
  /**
   * Display name.
   */
  name: string;
  /**
   * Owner database user identifier.
   */
  ownerUserId: number;
  /**
   * Optional plain-text summary shown on collection cards.
   */
  summary?: string | null;
  /**
   * Updated timestamp.
   */
  updatedAt: Date;
};

/**
 * Editable collection name, summary, description, and visibility.
 */
export type CollectionWriteInput = {
  /**
   * Optional description.
   */
  description: string | null;
  /**
   * Whether the record is private.
   */
  isPrivate: boolean;
  /**
   * Display name.
   */
  name: string;
  /**
   * Administrative reason for the operation.
   */
  reason?: string;
  /**
   * Optional plain-text summary.
   */
  summary?: string | null;
};

/** Minimal item presentation authorized for one status Trends surface. */
export type CollectionItemStatusTrendItem = {
  /** Stable physical item identifier. */
  collectionItemId: number;
  /** Parent collection used by current-item destinations. */
  collectionId: number;
  /** Whether the item is currently owned. */
  current: boolean;
  /** User-visible item name. */
  name: string;
  /** Public owner identifier used by current-item destinations. */
  ownerUserId: number;
  /** Catalog product identity for aggregate grouping. */
  productId: number;
  /** Deduplicated applicable status buckets, including unstatused. */
  statuses: CollectionItemStatusSearch[];
};

export {
  CollectionRuleError,
  type CollectionRuleErrorKind,
} from "./collection-rule-error.js";

/** Result of adding a product: the new item, or the counts that need confirmation. */
export type CollectionAddResult =
  | {
      /** Collection that holds the new item. */
      collectionId: number;
      /** New collection item. */
      collectionItemId: number;
      /** The product was added. */
      status: "added";
    }
  | {
      /** Owned item counts keyed by product ID. */
      duplicateCounts: Record<number, number>;
      /** The user already owns the product; resend with `confirmed: true`. */
      status: "duplicate";
    };

/** Database operations for user collections and their catalog items. */
export type CollectionsService = {
  /**
   * Applies a serialized collection-item approval decision with transactional auditing.
   *
   * @param input - Authenticated staff action, target, and nonblank reason.
   * @returns The resulting approval state, and the owner it notified.
   * @rejects When authorization, validation, lookup, persistence, or auditing fails.
   */
  decideItemApproval(input: {
    /** Requested approval transition. */
    action: CatalogApprovalAction;
    /** Authenticated administrator. */
    actor: Actor;
    /** Collection item being reviewed. */
    collectionItemId: number;
    /** Nonblank reason for the decision. */
    reason: string;
  }): Promise<ApprovalDecisionResult>;
  /**
   * Adds one Pen or Pen-part product with its owned part snapshot.
   *
   * @param input - Product, collection, serial, installed parts, and optional refill.
   * @returns Identifier of the created collection item.
   * @rejects When the product type, configuration, ownership, persistence, auditing, or logging fails.
   */
  addPenProduct(input: {
    /** Complete authored fountain-pen owned choices. */
    fountainPen?: FountainPenItemWrite;
    /** Actual owned-nib width, component materials, and plating. */
    nib?: NibItemWrite;
    /** Independently selected material options for an owned fountain pen. */
    materialAssignmentIds?: number[];
    /** Requested item privacy, when authored by the caller. */
    isPrivate?: boolean;
    /** Authenticated actor. */
    actor: Actor;
    /** Collection identifier. */
    collectionId?: number | null;
    /** Same-owner physical Pen parts installed on the new Pen. */
    installedPenPartCollectionItemIds: number[];
    /** Explicit acknowledgment for new customized owned installations. */
    customizationConfirmedPartCollectionItemIds?: number[];
    /** Complete installed actuation replacement; omission preserves retained pairs. */
    installedPenActuations?: InstalledPenActuationInput[];
    /** Optional custom finish snapshot. */
    customFinish: ProductWriteFinishOption | null;
    /** Optional description override. */
    description?: string | null;
    /** Display name override. */
    displayName: string;
    /** Optional catalog finish option to snapshot. */
    finishOptionId: number | null;
    /** Optional installed refill offering. */
    installedRefillOfferingId: number | null;
    /** Optional installed refill model. */
    installedRefillProductId: number | null;
    /** Selected material assignment, when the product has one. */
    materialAssignmentId: number | null;
    /** Optional collection created with the item. */
    newCollection?: CollectionWriteInput | null;
    /** Initial ownership period for this physical item. */
    ownership?: CollectionItemOwnershipStart;
    /** Optional owner-managed status assignments. */
    metadata?: CollectionItemMetadataWrite;
    /** Exact catalog product identifier. */
    productId: number;
    /** Exact Pen or Pen-part subtype. */
    productTypeSlug:
      | "fountain-pen"
      | "nib"
      | "pen"
      | "pen-actuator"
      | "pen-clip"
      | "pen-mechanism"
      | "pen-tip"
      | "pen-top-cap";
    /** Optional maker serial. */
    serialNumber?: string | null;
  }): Promise<number>;
  /**
   * Adds a spinner and optional button to a collection.
   *
   * @param input - Collection, spinner, optional button, overrides, and actor.
   * @returns Identifiers of the created spinner and optional button items.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  addSpinner(input: {
    /** Requested item privacy, when authored by the caller. */
    isPrivate?: boolean;
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /**
     * Bearing.
     */
    bearing?: string | null;
    /**
     * Button custom finish.
     */
    buttonCustomFinish: ProductWriteFinishOption | null;
    /**
     * Button finish option identifier.
     */
    buttonFinishOptionId: number | null;
    /**
     * Button material identifier.
     */
    buttonMaterialAssignmentId: number | null;
    /**
     * Button product identifier.
     */
    buttonProductId: number | null;
    /**
     * Spinner finish option identifier.
     */
    spinnerFinishOptionId: number | null;
    /**
     * Spinner custom finish.
     */
    spinnerCustomFinish: ProductWriteFinishOption | null;
    /**
     * Spinner material identifier.
     */
    spinnerMaterialAssignmentId: number;
    /**
     * Spinner product identifier.
     */
    spinnerProductId: number;
    /**
     * Collection identifier.
     */
    collectionId?: number | null;
    /**
     * Display name; omit it to keep the saved one.
     */
    displayName: string;
    /**
     * Optional description.
     */
    description?: string | null;
    /**
     * New collection.
     */
    newCollection?: CollectionWriteInput | null;
    /** Initial ownership period shared by the spinner and included button. */
    ownership?: CollectionItemOwnershipStart;
    /** Optional owner-managed status assignments. */
    metadata?: CollectionItemMetadataWrite;
    /** Optional maker serial. */
    serialNumber?: string | null;
  }): Promise<{
    /**
     * Button item identifier.
     */
    buttonItemId: number | null;
    /**
     * Spinner item identifier.
     */
    spinnerItemId: number;
  }>;
  /**
   * Adds a spinner button to a collection.
   *
   * @param input - Collection item, button product, overrides, and actor.
   * @returns Identifier of the created button item.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  addSpinnerButton(input: {
    /** Requested item privacy, when authored by the caller. */
    isPrivate?: boolean;
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /**
     * Custom finish.
     */
    customFinish: ProductWriteFinishOption | null;
    /**
     * Finish option identifier.
     */
    finishOptionId: number | null;
    /**
     * Material identifier.
     */
    materialAssignmentId: number;
    /**
     * Product identifier.
     */
    productId: number;
    /**
     * Collection identifier.
     */
    collectionId?: number | null;
    /**
     * Display name; omit it to keep the saved one.
     */
    displayName: string;
    /**
     * Optional description.
     */
    description?: string | null;
    /**
     * New collection.
     */
    newCollection?: CollectionWriteInput | null;
    /** Initial ownership period for this physical item. */
    ownership?: CollectionItemOwnershipStart;
    /** Optional owner-managed status assignments. */
    metadata?: CollectionItemMetadataWrite;
    /** Optional maker serial. */
    serialNumber?: string | null;
  }): Promise<number>;
  /**
   * Adds one standalone slider, plate set, or insert set to a collection.
   *
   * @param input - Collection, exact catalog product, appearance snapshot, and actor.
   * @returns Identifier of the created collection item.
   * @rejects When the product type, material, authorization, persistence, auditing, or logging fails.
   */
  addSliderProduct(input: {
    /** Requested item privacy, when authored by the caller. */
    isPrivate?: boolean;
    /** Authenticated actor. */
    actor: Actor;
    /** Collection identifier. */
    collectionId?: number | null;
    /** Optional custom finish snapshot. */
    customFinish: ProductWriteFinishOption | null;
    /** Optional description override. */
    description?: string | null;
    /** Display name override. */
    displayName: string;
    /** Optional catalog finish option to snapshot. */
    finishOptionId: number | null;
    /** Required selected material. */
    materialAssignmentId: number;
    /** Optional collection created with the item. */
    newCollection?: CollectionWriteInput | null;
    /** Initial ownership period for this physical item. */
    ownership?: CollectionItemOwnershipStart;
    /** Optional owner-managed status assignments. */
    metadata?: CollectionItemMetadataWrite;
    /** Exact catalog product identifier. */
    productId: number;
    /** Exact standalone slider product subtype. */
    productTypeSlug: "slider" | "slider-insert" | "slider-plate";
    /** Optional maker serial. */
    serialNumber?: string | null;
  }): Promise<number>;
  /**
   * Creates collection.
   *
   * @param input - Collection values and authenticated actor.
   * @returns Created collection.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  createCollection(
    input: CollectionWriteInput & {
      /**
       * Authenticated actor.
       */
      actor: Actor;
    },
  ): Promise<UserCollectionSummary>;
  /**
   * Adds any supported product to a collection, asking for confirmation when the user already owns it.
   *
   * @param input - Parsed create-item input and the acting user.
   * @returns The new item, or the owned counts when confirmation is needed.
   * @rejects When validation, authorization, persistence, auditing, or logging fails.
   */
  addProduct(
    input: CollectionAddInput & {
      /** User adding the product. */
      actor: Actor;
    },
  ): Promise<CollectionAddResult>;
  /**
   * Counts owned products.
   *
   * @param input - Actor and candidate product identifiers.
   * @returns Owned-item counts keyed by requested product identifier.
   * @rejects When the required catalog data cannot be queried.
   */
  countOwnedProducts(input: {
    /**
     * Actor Clerk user identifier.
     */
    actorClerkId: string;
    /**
     * Product identifiers.
     */
    productIds: number[];
  }): Promise<Record<number, number>>;
  /**
   * Moves or permanently deletes a collection and its contents.
   *
   * @param input - Authorized deletion request.
   * @returns Completion after the transaction commits.
   * @rejects When authorization, persistence, audit writing, or operation logging fails.
   */
  deleteCollection(input: {
    /** Actor requesting deletion. */
    actor: Actor;
    /** Explicit acknowledgement of collection deletion. */
    confirmed: boolean;
    /** Collection to delete. */
    collectionId: number;
    /** Collection receiving moved items, or null for permanent deletion. */
    destinationCollectionId: number | null;
    /** Required moderation reason when acting for another user. */
    reason?: string;
  }): Promise<void>;

  /**
   * Deletes only a currently owned selected item and its images, retaining linked items and catalog products.
   *
   * @param input - Confirmed owner or staff request with a reason for cross-owner intervention.
   * @returns Completion after the deletion and audit event commit.
   * @rejects When confirmation, authorization, auditing, persistence, or logging fails.
   */
  deleteItem(input: {
    /** Authenticated actor. */
    actor: Actor;
    /** Item to permanently delete. */
    collectionItemId: number;
    /** Explicit acknowledgement of irreversible deletion. */
    confirmed: boolean;
    /** Required nonblank reason for cross-owner deletion. */
    reason?: string;
  }): Promise<void>;

  /**
   * Loads valid deletion destinations and the affected item count.
   *
   * @param actor - Actor requesting the deletion choices.
   * @param collectionId - Collection being considered for deletion.
   * @returns Deletion context, or null when the collection is inaccessible.
   * @rejects When the user lookup or database query fails.
   */
  getDeletionContext(
    actor: Actor,
    collectionId: number,
  ): Promise<{
    /** Collections eligible to receive moved items. */
    destinations: UserCollectionSummary[];
    /** Number of items affected by deletion. */
    itemCount: number;
  } | null>;
  /**
   * Returns owned item.
   *
   * @param actor - Authenticated actor.
   * @param collectionItemId - Collection item identifier.
   * @returns Matching owned item, when available.
   * @rejects When the database query fails.
   */
  getOwnedItem(
    actor: Actor,
    collectionItemId: number,
  ): Promise<UserCollectionItem | null>;
  /**
   * Returns default collection name.
   *
   * @param actorClerkId - Actor clerk identifier.
   * @returns Default collection name synthesized from the owner's username.
   * @rejects When the user profile is incomplete or the database query fails.
   */
  getDefaultCollectionName(actorClerkId: string): Promise<string>;
  /**
   * Returns owned collection.
   *
   * @param actor - Authenticated actor.
   * @param collectionId - Collection identifier.
   * @returns Matching owned collection, when available.
   * @rejects When the user lookup or database query fails.
   */
  getOwnedCollection(
    actor: Actor,
    collectionId: number,
  ): Promise<UserCollectionSummary | null>;
  /**
   * Returns public collection.
   *
   * @param input - Owner, collection, and optional viewer context.
   * @returns Matching public collection, when available.
   * @rejects When the database query fails.
   */
  getPublicCollection(input: {
    /**
     * Collection identifier.
     */
    collectionId: number;
    /**
     * Owner database user identifier.
     */
    ownerUserId: number;
    /**
     * Optional viewer used to apply visibility rules.
     */
    viewer?: CatalogViewer;
  }): Promise<UserCollectionSummary | null>;
  /**
   * Lists one collection's items using owner, staff, and public visibility rules.
   *
   * @param input - Collection, owner, and optional authenticated viewer.
   * @returns Collection items visible to the viewer.
   * @rejects When the required catalog data cannot be queried.
   */
  listCollectionItems(input: {
    /** Parent collection identifier. */
    collectionId: number;
    /** Collection owner's database identifier. */
    ownerUserId: number;
    /** Optional authenticated viewer. */
    viewer?: CatalogViewer;
  }): Promise<UserCollectionItem[]>;
  /**
   * Returns public item.
   *
   * @param input - Owner, collection item, collection, and optional viewer context.
   * @returns Matching public item, when available.
   * @rejects When the required catalog data cannot be queried.
   */
  getPublicItem(input: {
    /**
     * Collection item identifier.
     */
    collectionItemId: number;
    /**
     * Collection identifier.
     */
    collectionId: number;
    /**
     * Owner database user identifier.
     */
    ownerUserId: number;
    /**
     * Optional viewer used to apply visibility rules.
     */
    viewer?: CatalogViewer;
  }): Promise<UserCollectionItem | null>;
  /**
   * Lists collection items owned by the actor.
   *
   * @param actor - Authenticated actor.
   * @param collectionId - Collection identifier.
   * @param options - Listing options.
   * @param options.includeDeparted - Also list sold, gifted, lost, and other departed items.
   * @returns Owned collection items visible to the actor.
   * @rejects When the required catalog data cannot be queried.
   */
  listOwned(
    actor: Actor,
    collectionId?: number,
    options?: {
      /** Also list sold, gifted, lost, and other departed items. */
      includeDeparted?: boolean;
    },
  ): Promise<UserCollectionItem[]>;
  /**
   * Lists exact owner-authorized status assignments, including latest Sold departures.
   * @param actor - Authenticated owner; staff permissions do not widen this scope.
   * @returns Minimal items without notes, prices, or authentication identifiers.
   * @rejects When the owner-scoped query fails.
   */
  listOwnedStatusItems(actor: Actor): Promise<CollectionItemStatusTrendItem[]>;
  /**
   * Lists exact anonymous status assignments, optionally scoped to a published profile.
   * @param ownerUsername - Exact published username, or omitted for app-wide public items.
   * @returns Visibility-filtered current items and non-linked Sold departures.
   * @rejects When the public profile or item query fails.
   */
  listPublicStatusItems(
    ownerUsername?: string,
  ): Promise<CollectionItemStatusTrendItem[]>;

  /**
   * Lists owned collections.
   *
   * @param actor - Authenticated actor.
   * @returns Matching owned collections.
   * @rejects When the required catalog data cannot be queried.
   */
  listOwnedCollections(actor: Actor): Promise<UserCollectionSummary[]>;
  /**
   * Lists product items.
   *
   * @param productId - Product identifier.
   * @param viewer - Optional catalog viewer.
   * @returns Matching product items.
   * @rejects When the required catalog data cannot be queried.
   */
  listProductItems(
    productId: number,
    viewer?: CatalogViewer,
  ): Promise<UserCollectionItem[]>;
  /**
   * Lists owners with public collections or items.
   *
   * @param viewer - Optional catalog viewer.
   * @param ownerUserId - Only this owner, when given.
   * @returns Matching owners.
   * @rejects When the required catalog data cannot be queried.
   */
  listOwners(
    viewer?: CatalogViewer,
    ownerUserId?: number,
  ): Promise<PublicCollectionOwner[]>;
  /**
   * Sets collection visibility.
   *
   * @param input - Collection, visibility state, actor, and optional moderation reason.
   * @returns Completion after collection visibility is stored.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  setCollectionVisibility(input: {
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /**
     * Collection identifier.
     */
    collectionId: number;
    /**
     * Whether the record is private.
     */
    isPrivate: boolean;
    /**
     * Administrative reason for the operation.
     */
    reason?: string;
  }): Promise<void>;
  /**
   * Sets item visibility.
   *
   * @param input - Collection item, visibility state, actor, and optional moderation reason.
   * @returns Completion after item visibility is stored.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  setItemVisibility(input: {
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /**
     * Collection item identifier.
     */
    collectionItemId: number;
    /**
     * Whether the record is private.
     */
    isPrivate: boolean;
    /**
     * Administrative reason for the operation.
     */
    reason?: string;
  }): Promise<void>;
  /**
   * Updates item.
   *
   * @param input - Collection item, editable overrides, and authenticated actor.
   * @returns Completion after the collection item is updated.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  updateItem(input: {
    /** Complete replacement fountain-pen choices. */
    fountainPen?: FountainPenItemWrite;
    /** Replacement owned-nib actual selections. */
    nib?: NibItemWrite;
    /** Independent material-option selections for fountain pens. */
    materialAssignmentIds?: number[];
    /** Requested item privacy, when authored by the caller. */
    isPrivate?: boolean;
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /**
     * Bearing.
     */
    bearing?: string | null;
    /**
     * Collection identifier.
     */
    collectionId?: number;
    /**
     * Collection item identifier.
     */
    collectionItemId: number;
    /** Replacement physical parts installed on an owned Pen. */
    installedPenPartCollectionItemIds?: number[];
    /** Explicit acknowledgment for new customized owned installations. */
    customizationConfirmedPartCollectionItemIds?: number[];
    /** Complete installed actuation replacement; omission preserves retained pairs. */
    installedPenActuations?: InstalledPenActuationInput[];
    /**
     * Custom finish. Omit both finish fields to keep the saved finish.
     */
    customFinish?: ProductWriteFinishOption | null;
    /**
     * Finish option identifier. Omit both finish fields to keep the saved finish.
     */
    finishOptionId?: number | null;
    /**
     * Display name; omit it to keep the saved one.
     */
    displayName?: string;
    /**
     * Optional description.
     */
    description?: string | null;
    /**
     * Installed button.
     */
    installedButton?: {
      /**
       * Collection item identifier.
       */
      collectionItemId: number;
      /**
       * Custom finish. Omit both finish fields to keep the saved finish.
       */
      customFinish?: ProductWriteFinishOption | null;
      /**
       * Finish option identifier. Omit both finish fields to keep the saved finish.
       */
      finishOptionId?: number | null;
      /**
       * Material identifier.
       */
      materialAssignmentId?: number | null;
    } | null;
    /** Slider insert to install, or `null` to detach the current insert. */
    installedInsert?: {
      /** Owned slider insert collection-item identifier. */
      collectionItemId: number;
    } | null;
    /** Installed refill offering, or `null` to clear it. */
    installedRefillOfferingId?: number | null;
    /** Installed refill model, or `null` to clear it. */
    installedRefillProductId?: number | null;
    /** Slider plate to install, or `null` to detach the current plate. */
    installedPlate?: {
      /** Owned slider plate collection-item identifier. */
      collectionItemId: number;
    } | null;
    /** Owned slider magnet snapshot, or `null` to clear it. */
    magnetConfiguration?: SliderMagnetConfiguration | null;
    /**
     * Material identifier.
     */
    materialAssignmentId?: number | null;
    /** Current period correction, departure, or a new reacquisition period. */
    ownership?: CollectionItemOwnershipWrite;
    /** Optional owner-managed status assignments. */
    metadata?: CollectionItemMetadataWrite;
    /**
     * Administrative reason for the operation.
     */
    reason?: string;
    /** Optional maker serial. */
    serialNumber?: string | null;
  }): Promise<void>;
  /**
   * Updates collection.
   *
   * @param input - Collection identifier, values to change, and authenticated actor. An omitted value keeps the saved one.
   * @returns Updated collection.
   * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
   */
  updateCollection(
    input: Partial<CollectionWriteInput> & {
      /**
       * Authenticated actor.
       */
      actor: Actor;
      /**
       * Collection identifier.
       */
      collectionId: number;
    },
  ): Promise<UserCollectionSummary>;
};

/**
 * Creates catalog and collection operations backed by the database.
 *
 * @param db - Database used for catalog persistence.
 * @param logger - Structured operation logger.
 * @param users - Optional user service required by audited mutations.
 * @param audit - Optional audit service required by audited mutations.
 * @param geocode - Optional address lookup; without it, saving a changed maker address fails as unavailable.
 * @returns Catalog operations bound to the supplied dependencies.
 * @rejects When a returned operation fails validation, authorization, address lookup, or persistence.
 */
export function createCatalogService(
  db: Database,
  logger: Logger,
  users?: UsersService,
  audit?: AuditService,
  geocode?: Geocode,
): CatalogService {
  /**
   * Looks up a changed maker address, outside any transaction so a slow lookup holds no locks.
   *
   * @param address - Submitted address, or `undefined` to keep the stored one.
   * @param stored - Address stored before the save.
   * @param locale - Language for the place name.
   * @param attributes - Safe log attributes of the save.
   * @returns `undefined` when the address is absent or unchanged; otherwise the address to write and its pin, `null` for a cleared address.
   * @rejects With `web.admin.makers.locationIncomplete`, `locationNotFound` or `locationUnavailable`.
   */
  async function lookUpChangedAddress(
    address: MakerAddress | undefined,
    stored: MakerAddress,
    locale: string,
    attributes: ReturnType<typeof actorAttributes>,
  ) {
    if (!address || sameMakerAddress(address, stored)) return undefined;
    if (!isCompleteOrEmptyAddress(address))
      throw new Error("web.admin.makers.locationIncomplete");
    const { countryCode } = address;
    if (!countryCode) return { address, pin: null };
    if (!geocode) throw new Error(geocoderUnavailable);
    const pin = await logger.operation(
      loggerMessages.database.catalog.geocodeMakerAddress,
      () => geocode({ ...address, countryCode }, locale),
      attributes,
    );
    logger.info(loggerMessages.database.catalog.geocodeMakerAddressResult, {
      attributes: {
        ...attributes.attributes,
        precision: pin?.precision ?? "none",
      },
    });
    if (!pin) throw new Error("web.admin.makers.locationNotFound");
    return { address, pin };
  }

  return {
    /**
     * Reads shared fountain-pen form references.
     * @returns Canonical lookup lists.
     * @rejects When reference queries fail.
     */
    async listFountainPenOptions() {
      return await listFountainPenOptions(db);
    },
    /**
     * Appends one validated structured Pens catalog record.
     *
     * @param input - Structured Pens mutation and authenticated actor.
     * @returns The created or updated record identifier.
     * @rejects When authorization, ownership, ordering, or evidence is invalid.
     */
    async authorPensCatalog(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Product does not exist.");
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      return await loggedMutation(
        logger,
        loggerMessages.database.catalog.authorPensCatalog,
        () =>
          db.transaction(async (tx) => {
            /**
             * Audits and returns a completed Pens mutation.
             *
             * @param row - Created or updated row.
             * @returns The supplied row after its audit record is queued.
             */
            const complete = async (row: {
              /** Created or updated record identifier. */
              id: number;
            }) => {
              if (dependencies && actorUser)
                await writeProductAdminAudit(dependencies.audit, tx, {
                  actor: input.actor,
                  actorUser,
                  after: { id: row.id, kind: input.kind },
                  definition: productAudit.pensCatalogAuthored,
                  targetId: row.id,
                });
              return row;
            };
            if (
              input.kind === "refill-tip-style" ||
              input.kind === "refill-ink-color"
            ) {
              const name = requireBoundedText(input.name, 80, "name");
              const slug = requireBoundedText(input.slug, 80, "slug");
              const table =
                input.kind === "refill-tip-style"
                  ? schema.refillTipStyle
                  : schema.refillInkColor;
              const [row] = await tx
                .insert(table)
                .values({ name, slug })
                .returning({ id: table.id });
              if (!row) throw new Error("Failed to create refill lookup.");
              return await complete(row);
            }
            if (input.kind === "compatibility-group") {
              const [concept] = await tx
                .select({ id: schema.catalogTerminologyConcept.id })
                .from(schema.catalogTerminologyConcept)
                .where(
                  and(
                    eq(schema.catalogTerminologyConcept.id, input.conceptId),
                    eq(
                      schema.catalogTerminologyConcept.namespace,
                      "refill-compatibility-group",
                    ),
                  ),
                )
                .limit(1);
              if (!concept)
                throw new Error("Compatibility group concept does not exist.");
              const [row] = await tx
                .insert(schema.refillCompatibilityGroup)
                .values({ conceptId: concept.id })
                .returning({ id: schema.refillCompatibilityGroup.id });
              if (!row)
                throw new Error("Failed to create compatibility group.");
              return await complete(row);
            }
            if (input.kind === "refill-offering") {
              await assertProductHasType(tx, input.refillProductId, ["refill"]);
              const tipSize = requireBoundedText(input.tipSize, 80, "tip size");
              const [row] = await tx
                .insert(schema.refillOffering)
                .values({
                  inkColorId: input.inkColorId,
                  normalizedTipSize: normalizeCatalogSearch(tipSize),
                  refillProductId: input.refillProductId,
                  tipSize,
                  tipStyleId: input.tipStyleId,
                })
                .returning({ id: schema.refillOffering.id });
              if (!row) throw new Error("Failed to create refill offering.");
              return await complete(row);
            }
            if (input.kind === "offering-identifier") {
              const sourceValue = requireBoundedText(
                input.sourceValue,
                200,
                "identifier",
              );
              const [row] = await tx
                .insert(schema.refillOfferingIdentifier)
                .values({
                  comparisonRule: "trim",
                  comparisonValue: sourceValue.trim(),
                  kind: input.identifierKind,
                  makerId: input.makerId,
                  offeringId: input.offeringId,
                  sourceValue,
                })
                .returning({ id: schema.refillOfferingIdentifier.id });
              if (!row) throw new Error("Failed to create identifier.");
              return await complete(row);
            }
            if (input.kind === "compatibility-membership") {
              await assertProductHasType(tx, input.refillProductId, ["refill"]);
              const [row] = await tx
                .insert(schema.refillCompatibilityGroupMembership)
                .values({
                  groupId: input.groupId,
                  refillProductId: input.refillProductId,
                })
                .returning({
                  id: schema.refillCompatibilityGroupMembership.id,
                });
              if (!row) throw new Error("Failed to create group membership.");
              return await complete(row);
            }
            if (input.kind === "compatibility-membership-remove") {
              const [row] = await tx
                .delete(schema.refillCompatibilityGroupMembership)
                .where(
                  and(
                    eq(
                      schema.refillCompatibilityGroupMembership.id,
                      input.membershipId,
                    ),
                    eq(
                      schema.refillCompatibilityGroupMembership.refillProductId,
                      input.refillProductId,
                    ),
                  ),
                )
                .returning({
                  id: schema.refillCompatibilityGroupMembership.id,
                });
              if (!row)
                throw new Error("Compatibility membership does not exist.");
              return await complete(row);
            }
            throw new Error("Unsupported Pens catalog action.");
          }),
      );
    },
    /**
     * Creates an audited maker-scoped catalog terminology alias.
     *
     * @param input - Alias concept, label, maker, preference, and actor.
     * @returns Created terminology alias.
     * @rejects When authorization, validation, persistence, auditing, or logging fails.
     */
    async createTerminologyAlias(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Product does not exist.");
      if (input.canonicalNamespace !== "product-type")
        throw new Error("Catalog terminology namespace is not registered.");
      const canonicalKey = catalogProductType(input.canonicalKey);
      const label = input.label.trim();
      const normalizedValue = normalizeCatalogSearch(label);
      if (!label || label.length > 80 || !normalizedValue)
        throw new Error("Alias must be between 1 and 80 characters.");
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      return await loggedMutation(
        logger,
        loggerMessages.database.catalog.createTerminologyAlias,
        () =>
          db.transaction(async (tx) => {
            const [makerRow] = await tx
              .select({ id: schema.maker.id, name: schema.maker.name })
              .from(schema.maker)
              .where(eq(schema.maker.id, input.makerId))
              .limit(1);
            if (!makerRow) throw new Error("Maker does not exist.");
            const [concept] = await tx
              .select({ id: schema.catalogTerminologyConcept.id })
              .from(schema.catalogTerminologyConcept)
              .where(
                and(
                  eq(
                    schema.catalogTerminologyConcept.namespace,
                    input.canonicalNamespace,
                  ),
                  eq(schema.catalogTerminologyConcept.key, canonicalKey),
                ),
              )
              .limit(1);
            if (!concept)
              throw new Error("Catalog terminology concept does not exist.");
            const [row] = await tx
              .insert(schema.catalogTerminologyAlias)
              .values({
                canonicalNamespace: input.canonicalNamespace,
                conceptId: concept.id,
                isPreferred: input.isPreferred,
                label,
                makerId: input.makerId,
                normalizedValue,
              })
              .returning()
              .catch(mapCatalogNameConflict);
            if (!row) throw new Error("Failed to create terminology alias.");
            const result: CatalogTerminologyAlias = {
              ...row,
              canonicalKey,
              canonicalNamespace: "product-type",
              makerId: input.makerId,
              makerName: makerRow.name,
            };
            if (dependencies && actorUser) {
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: {
                  canonicalKey,
                  canonicalNamespace: "product-type",
                  isPreferred: row.isPreferred,
                  label: row.label,
                  makerId: row.makerId,
                  normalizedValue: row.normalizedValue,
                },
                definition: productAudit.terminologyAliasCreated,
                targetId: row.id,
              });
            }
            return result;
          }),
        actorAttributes(input.actor.clerkId, {
          canonicalKey,
          makerId: input.makerId,
        }),
      );
    },
    /**
     * Attaches images.
     *
     * @param input - Target, uploaded files, and authenticated actor.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async attachImages(input) {
      const collectionDependencies = requireCollectionAudit(
        users,
        audit,
        input.target.type,
      );
      const productDependencies =
        input.target.type === "product" || input.target.type === "material"
          ? requireProductAudit(users, audit)
          : null;
      const dependencies = collectionDependencies ?? productDependencies;
      const actorUser = dependencies
        ? await dependencies.users.getByClerkId(input.actor.clerkId)
        : null;
      if (dependencies && !actorUser)
        throw new Error("Image target does not exist.");
      await loggedMutation(
        logger,
        loggerMessages.database.catalog.attachImages,
        () =>
          db.transaction(async (tx) => {
            await lockTarget(tx, input.target);
            const collectionContext = await collectionImageTargetContext(
              tx,
              input.target,
            );
            const productContext = await productImageTargetContext(
              tx,
              input.target,
            );
            const materialContext = await materialImageTargetContext(
              tx,
              input.target,
            );
            const before = await collectionImageState(tx, input.target);
            await attachStoredImages(tx, input);
            if (input.target.type === "product" && input.files.length)
              await touchProductUpdatedAt(tx, input.target.id);
            if (collectionContext) {
              const after = await collectionImageState(tx, input.target);
              if (!collectionDependencies || !actorUser)
                throw new Error("Collection audit is not configured.");
              await writeCollectionAudit(collectionDependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after,
                before,
                definition:
                  input.target.type === "collection_item"
                    ? collectionAudit.imageAdded
                    : before.currentImageId === null
                      ? collectionAudit.coverAdded
                      : collectionAudit.coverReplaced,
                ownerUserId: collectionContext.ownerUserId,
                reason: input.reason,
                targetId: input.target.id,
              });
            } else if (productContext) {
              if (!productDependencies || !actorUser)
                throw new Error("Product audit is not configured.");
              await writeProductAudit(productDependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: await collectionImageState(tx, input.target),
                before,
                definition: productAudit.imageAdded,
                ownerClerkId: productContext.ownerClerkId,
                ownerUserId: productContext.ownerUserId,
                reason: input.reason,
                targetId: input.target.id,
              });
            } else if (materialContext) {
              if (!productDependencies || !actorUser)
                throw new Error("Product audit is not configured.");
              await writeProductAdminAudit(productDependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: await collectionImageState(tx, input.target),
                before,
                definition: productAudit.materialImageAdded,
                targetId: materialContext.materialId,
              });
            }
          }),
        actorAttributes(input.actor.clerkId),
      );
    },
    /**
     * Selects collection cover.
     *
     * @param input - Collection, selected image, and authenticated actor.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async selectCollectionCover(input) {
      const dependencies = requireCollectionAudit(users, audit, "collection");
      if (!dependencies) throw new Error("Collection audit is not configured.");
      const actorUser = await dependencies.users.getByClerkId(
        input.actor.clerkId,
      );
      if (!actorUser)
        throw new CollectionRuleError(
          "not_found",
          "Collection does not exist.",
        );
      await loggedMutation(
        logger,
        loggerMessages.database.catalog.selectCollectionCover,
        () =>
          db.transaction(async (tx) => {
            const context = await collectionImageTargetContext(tx, {
              id: input.collectionId,
              type: "collection",
            });
            if (!context)
              throw new CollectionRuleError(
                "not_found",
                "Collection does not exist.",
              );
            const before = await collectionImageState(tx, {
              id: input.collectionId,
              type: "collection",
            });
            await selectStoredCover(tx, input);
            await writeCollectionAudit(dependencies.audit, tx, {
              actor: input.actor,
              actorUser,
              after: await collectionImageState(tx, {
                id: input.collectionId,
                type: "collection",
              }),
              before,
              definition:
                input.imageId === null
                  ? collectionAudit.coverCleared
                  : collectionAudit.coverSelected,
              ownerUserId: context.ownerUserId,
              reason: input.reason,
              targetId: input.collectionId,
            });
          }),
        actorAttributes(input.actor.clerkId),
      );
    },
    /**
     * Creates color.
     *
     * @param input - Color name, slug, hex value, and authenticated actor.
     * @returns Created color.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async createColor(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Product does not exist.");
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      return await logger.operation(
        loggerMessages.database.catalog.createColor,
        async () =>
          await db.transaction(async (tx) => {
            const [duplicate] = await tx
              .select({ id: schema.color.id })
              .from(schema.color)
              .where(
                eq(sql`lower(${schema.color.name})`, input.name.toLowerCase()),
              )
              .limit(1);
            if (duplicate) throw new Error("Color name already exists.");

            const [row] = await tx
              .insert(schema.color)
              .values({ hex: input.hex, name: input.name, slug: input.slug })
              .returning({
                hex: schema.color.hex,
                id: schema.color.id,
                name: schema.color.name,
                slug: schema.color.slug,
              })
              .catch(mapCatalogNameConflict);
            if (!row) throw new Error("Failed to create color.");
            if (dependencies && actorUser) {
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: row,
                definition: productAudit.colorCreated,
                targetId: row.id,
              });
            }
            return row;
          }),
        actorAttributes(input.actor.clerkId, { slug: input.slug }),
      );
    },
    /**
     * Creates finish.
     *
     * @param input - Finish name, slug, and authenticated actor.
     * @returns Created finish.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async createFinish(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Product does not exist.");
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      return await logger.operation(
        loggerMessages.database.catalog.createFinish,
        async () =>
          await db.transaction(async (tx) => {
            const [duplicate] = await tx
              .select({ id: schema.finish.id })
              .from(schema.finish)
              .where(
                eq(sql`lower(${schema.finish.name})`, input.name.toLowerCase()),
              )
              .limit(1);
            if (duplicate) throw new Error("Finish name already exists.");

            const [row] = await tx
              .insert(schema.finish)
              .values({ name: input.name, slug: input.slug })
              .returning({
                id: schema.finish.id,
                name: schema.finish.name,
                slug: schema.finish.slug,
              })
              .catch(mapCatalogNameConflict);
            if (!row) throw new Error("Failed to create finish.");
            if (dependencies && actorUser) {
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: row,
                definition: productAudit.finishCreated,
                targetId: row.id,
              });
            }
            return row;
          }),
        actorAttributes(input.actor.clerkId, { slug: input.slug }),
      );
    },
    /**
     * Creates maker.
     *
     * @param input - Maker name, optional root URL, and authenticated actor.
     * @returns Created maker.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async createMaker(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Product does not exist.");
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      // Fail a duplicate name before spending a lookup on it.
      const [taken] = await db
        .select({ id: schema.maker.id })
        .from(schema.maker)
        .where(eq(sql`lower(${schema.maker.name})`, input.name.toLowerCase()))
        .limit(1);
      if (taken) throw new Error("Maker name already exists.");
      const links = parseMakerLinks(input.links ?? []);
      const phone = input.phone
        ? parseMakerPhone(input.phone, input.address?.countryCode ?? null)
        : null;
      const located = await lookUpChangedAddress(
        input.address,
        emptyMakerAddress,
        input.locale ?? "en-US",
        actorAttributes(input.actor.clerkId),
      );
      return await logger.operation(
        loggerMessages.database.catalog.createMaker,
        async () =>
          await db.transaction(async (tx) => {
            await tx.execute(
              sql`select pg_advisory_xact_lock(hashtext('makers.slug'))`,
            );
            const [duplicate] = await tx
              .select({ id: schema.maker.id })
              .from(schema.maker)
              .where(
                eq(sql`lower(${schema.maker.name})`, input.name.toLowerCase()),
              )
              .limit(1);
            if (duplicate) throw new Error("Maker name already exists.");

            const existingSlugs = await tx
              .select({ slug: schema.maker.slug })
              .from(schema.maker);
            const slug = nextAvailableSlug(input.name, [
              // Reserved for the `/makers/map` route.
              "map",
              ...existingSlugs.map((maker) => maker.slug),
            ]);

            const [row] = await tx
              .insert(schema.maker)
              .values({
                ...(located
                  ? makerLocationColumns(located.address, located.pin)
                  : {}),
                description: input.description ?? null,
                name: input.name,
                phone,
                rootUrl: input.rootUrl,
                slug,
              })
              .returning(makerProfileColumns)
              .catch(mapCatalogNameConflict);
            if (!row) throw new Error("Failed to create maker.");
            await replaceMakerLinks(tx, row.id, links);
            if (dependencies && actorUser) {
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: { ...row, links },
                definition: productAudit.makerCreated,
                targetId: row.id,
              });
            }
            return {
              ...toCatalogMakerProfile(row),
              images: [],
              links,
              logo: { dark: null, light: null },
              pin: located?.pin ?? null,
            };
          }),
        actorAttributes(input.actor.clerkId),
      );
    },
    /**
     * Creates material.
     *
     * @param input - Material name, optional description, and authenticated actor.
     * @returns Created material.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async createMaterial(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Material does not exist.");
      const values = normalizeMaterialWrite(input);
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      return await logger.operation(
        loggerMessages.database.catalog.createMaterial,
        async () =>
          await db.transaction(async (tx) => {
            const [duplicate] = await tx
              .select({ id: schema.material.id })
              .from(schema.material)
              .where(
                eq(
                  sql`lower(${schema.material.name})`,
                  values.name.toLowerCase(),
                ),
              )
              .limit(1);
            if (duplicate) throw new Error("Material name already exists.");
            const slug = await nextMaterialSlug(tx, values.name);

            const [row] = await tx
              .insert(schema.material)
              .values({ ...values, slug })
              .returning({
                description: schema.material.description,
                id: schema.material.id,
                name: schema.material.name,
                slug: schema.material.slug,
              })
              .catch(mapCatalogNameConflict);
            if (!row) throw new Error("Failed to create material.");
            if (dependencies && actorUser) {
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: row,
                definition: productAudit.materialCreated,
                targetId: row.id,
              });
            }
            return { ...row, images: [], specifics: [] };
          }),
        actorAttributes(input.actor.clerkId),
      );
    },
    /**
     * Creates pattern.
     *
     * @param input - Pattern name, slug, and authenticated actor.
     * @returns Created pattern.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async createPattern(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Product does not exist.");
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      return await logger.operation(
        loggerMessages.database.catalog.createPattern,
        async () =>
          await db.transaction(async (tx) => {
            const [duplicate] = await tx
              .select({ id: schema.pattern.id })
              .from(schema.pattern)
              .where(
                eq(
                  sql`lower(${schema.pattern.name})`,
                  input.name.toLowerCase(),
                ),
              )
              .limit(1);
            if (duplicate) throw new Error("Pattern name already exists.");

            const [row] = await tx
              .insert(schema.pattern)
              .values({ name: input.name, slug: input.slug })
              .returning({
                id: schema.pattern.id,
                name: schema.pattern.name,
                slug: schema.pattern.slug,
              })
              .catch(mapCatalogNameConflict);
            if (!row) throw new Error("Failed to create pattern.");
            if (dependencies && actorUser) {
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: row,
                definition: productAudit.patternCreated,
                targetId: row.id,
              });
            }
            return row;
          }),
        actorAttributes(input.actor.clerkId, { slug: input.slug }),
      );
    },
    /**
     * Creates a reusable slider magnet preset.
     *
     * @param input - Authorized preset fields.
     * @returns Created preset.
     * @rejects When authorization, validation, persistence, auditing, or logging fails.
     */
    async createSliderMagnetPreset(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Slider magnet preset does not exist.");
      const values = sliderMagnetPresetValues(input);
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      return await logger.operation(
        loggerMessages.database.catalog.createSliderMagnetPreset,
        async () =>
          await db.transaction(async (tx) => {
            const [preset] = await tx
              .insert(schema.sliderMagnetPreset)
              .values(values)
              .returning({
                configuration: schema.sliderMagnetPreset.configuration,
                id: schema.sliderMagnetPreset.id,
                magnetLayout: schema.sliderMagnetPreset.magnetLayout,
                name: schema.sliderMagnetPreset.name,
              });
            if (!preset)
              throw new Error("Failed to create slider magnet preset.");
            if (dependencies && actorUser)
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: preset,
                definition: productAudit.sliderMagnetPresetCreated,
                targetId: preset.id,
              });
            return preset;
          }),
        actorAttributes(input.actor.clerkId),
      );
    },
    /**
     * Creates product.
     *
     * @param input - Product fields, finish options, and authenticated actor.
     * @returns Created product.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async createProduct(input) {
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      return await logger.operation(
        loggerMessages.database.catalog.createProduct,
        async () => {
          const [type] = await db
            .select({ id: schema.productType.id })
            .from(schema.productType)
            .where(eq(schema.productType.slug, input.productTypeSlug))
            .limit(1);
          if (!type) throw new Error("Product type does not exist.");
          assertProductMaterialsAndAppearance(input);
          assertPensProductFields(input);
          await validateFinishOptions(db, input.finishOptions);

          const productId = await db.transaction(async (tx) => {
            const [row] = await tx
              .insert(schema.product)
              .values({
                ...(input.description !== undefined
                  ? {
                      description: normalizeOptionalDescription(
                        input.description,
                      ),
                    }
                  : {}),
                makerId: input.makerId,
                name: input.name,
                ownerClerkId: input.actor.clerkId,
                productTypeId: type.id,
                slug: input.slug,
              })
              .returning({ id: schema.product.id });
            if (!row) throw new Error("Failed to create product.");

            await replaceProductLinks(tx, row.id, input.productLinks ?? []);

            if (input.materialAssignments.length) {
              await insertProductMaterialCombinations(
                tx,
                row.id,
                input.materialAssignments,
              );
            }

            await replaceProductFinishOptions(tx, row.id, input.finishOptions);

            await assertProductRelationships(tx, row.id, input);
            await insertProductSubtype(tx, row.id, input);
            await replaceRefillCompatibility(tx, row.id, input);
            await replaceCompatiblePenParts(tx, row.id, input);
            await replacePenActuation(tx, row.id, input);
            await replaceProductAliases(
              tx,
              row.id,
              input.aliases ?? [],
              input.actor.clerkId,
            );
            if (dependencies && actorUser) {
              const [created] = await queryProducts(
                tx as unknown as Database,
                input.productTypeSlug,
                input.slug,
                input.actor,
              );
              if (!created) throw new Error("Failed to load created product.");
              await writeProductAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: productAuditState(created),
                definition: productAudit.productCreated,
                ownerClerkId: input.actor.clerkId,
                ownerUserId: actorUser.id,
                targetId: row.id,
              });
            }
            return row.id;
          });

          const created = await this.getProduct(
            input.productTypeSlug,
            input.slug,
            input.actor,
          );
          if (!created || created.id !== productId) {
            throw new Error("Failed to load created product.");
          }
          return created;
        },
        productAttributes(input),
      );
    },
    /**
     * Returns product.
     *
     * @param productTypeSlug - Product type slug.
     * @param productSlug - Product slug.
     * @param viewer - Optional catalog viewer.
     * @returns Matching product, when available.
     * @rejects When product data cannot be queried.
     */
    async getProduct(productTypeSlug, productSlug, viewer) {
      const products = await queryProducts(
        db,
        productTypeSlug,
        productSlug,
        viewer,
      );
      return products[0] ?? null;
    },
    /**
     * Searches approved public products and the viewer's own products.
     *
     * @param input - Search input.
     * @returns Ranked page of matching products.
     * @rejects When product data cannot be queried.
     */
    async searchProducts({
      page: requestedPage,
      productTypeSlug,
      query,
      viewer,
    }) {
      const text = query.trim();
      const page = Math.max(1, Math.trunc(requestedPage ?? 1));
      const empty = {
        items: [],
        page,
        pageSize: productSearchPageSize,
        total: 0,
      };
      if (text.length < SEARCH_QUERY_MIN_LENGTH) return empty;
      const typeFilter = productTypeSlug
        ? sql`product_types.slug = ${productTypeSlug}`
        : sql`true`;
      // The index holds only public products, so the viewer's own unlisted products are matched here on the same fields except description.
      const result = await db.execute(sql`
        with query as (select ${searchQueryExpression(text)} as value),
        matches as (
          select search_documents.source_id as id,
            ts_rank_cd(search_documents.search_vector, query.value) as rank
          from search_documents cross join query
          where search_documents.kind = 'product'
            and search_documents.search_vector @@ query.value
          union all
          select own.id, ts_rank_cd(own_vector.value, query.value) as rank
          from product own
          join makers on makers.id = own.maker_id
          join product_types own_type on own_type.id = own.product_type_id
          left join lateral (
            select string_agg(label, ' ') as labels
            from product_alias where product_id = own.id
          ) aliases on true
          left join lateral (
            select concat_ws(' ', concept.canonical_label_fallback, string_agg(alias.label, ' ')) as labels
            from catalog_terminology_concept concept
            left join catalog_terminology_alias alias
              on alias.canonical_namespace = concept.namespace and alias.concept_id = concept.id
            where concept.namespace = 'product-type' and concept.key = own_type.slug
            group by concept.id, concept.canonical_label_fallback
          ) type_terms on true
          cross join query
          cross join lateral (
            select setweight(to_tsvector('simple', normalize_search_text(concat_ws(' ', own.name, aliases.labels))), 'A') ||
              setweight(to_tsvector('simple', normalize_search_text(concat_ws(' ', makers.name, own_type.name, type_terms.labels))), 'B') as value
          ) own_vector
          where own.owner_clerk_id = ${viewer.clerkId}
            and not (own.approval_status = 'approved' and not own.is_private)
            and own_vector.value @@ query.value
        ),
        ranked as (
          select id, max(rank) as rank from matches group by id
        ),
        filtered as (
          select ranked.id, ranked.rank, product.name
          from ranked
          join product on product.id = ranked.id
          join product_types on product_types.id = product.product_type_id
          where ${typeFilter}
        )
        -- The left join keeps one row, and so the total, when the page is past the end.
        select page_rows.id, (select count(*) from filtered) as total
        from (select 1) one
        left join lateral (
          select filtered.id from filtered
          order by
            (normalize_search_text(filtered.name) = normalize_search_text(${text})) desc,
            (normalize_search_text(filtered.name) like normalize_search_text(${text}) || '%') desc,
            filtered.rank desc,
            normalize_search_text(filtered.name),
            filtered.id
          limit ${productSearchPageSize} offset ${(page - 1) * productSearchPageSize}
        ) page_rows on true
      `);
      const rows = result.rows as Array<{
        /** Matching product ID, or `null` past the last page. */
        id: number | string | null;
        /** Matching products across all pages. */
        total: number | string;
      }>;
      const total = Number(rows[0]?.total ?? 0);
      const ids = rows.flatMap((row) =>
        row.id === null ? [] : [Number(row.id)],
      );
      if (ids.length === 0) return { ...empty, total };
      const products = new Map(
        (
          await queryProducts(
            db,
            undefined,
            undefined,
            { ...viewer, role: "user" },
            ids,
          )
        ).map((product) => [product.id, product]),
      );
      return {
        items: ids.flatMap((id) => products.get(id) ?? []),
        page,
        pageSize: productSearchPageSize,
        total,
      };
    },
    /**
     * Deletes a reusable slider magnet preset.
     *
     * @param input - Authorized preset identifier.
     * @returns Completion after deletion.
     * @rejects When authorization, lookup, persistence, auditing, or logging fails.
     */
    async deleteSliderMagnetPreset(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Slider magnet preset does not exist.");
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      await logger.operation(
        loggerMessages.database.catalog.deleteSliderMagnetPreset,
        async () =>
          await db.transaction(async (tx) => {
            const [before] = await tx
              .delete(schema.sliderMagnetPreset)
              .where(eq(schema.sliderMagnetPreset.id, input.presetId))
              .returning({
                configuration: schema.sliderMagnetPreset.configuration,
                id: schema.sliderMagnetPreset.id,
                magnetLayout: schema.sliderMagnetPreset.magnetLayout,
                name: schema.sliderMagnetPreset.name,
              });
            if (!before)
              throw new Error("Slider magnet preset does not exist.");
            if (dependencies && actorUser)
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                before,
                definition: productAudit.sliderMagnetPresetDeleted,
                targetId: before.id,
              });
          }),
        actorAttributes(input.actor.clerkId, { presetId: input.presetId }),
      );
    },
    /**
     * Applies one serialized product approval transition.
     *
     * @param input - Authorized approval decision.
     * @returns The resulting approval state, and the owner it notified.
     * @rejects When authorization, validation, lookup, persistence, or auditing fails.
     */
    async decideProductApproval(input) {
      if (!hasPermission(input.actor, "products.manage")) {
        throw new Error("Product does not exist.");
      }
      const reason = input.reason.trim();
      if (!reason || reason.length > 1000) {
        throw new Error("A decision reason is required.");
      }
      if (!users || !audit) throw new Error("Product audit is not configured.");
      return await loggedMutation(
        logger,
        loggerMessages.database.catalog.updateProduct,
        async () =>
          await db.transaction(async (tx) => {
            const [product] = await tx
              .select({
                approvalStatus: schema.product.approvalStatus,
                approvalDecidedAt: schema.product.approvalDecidedAt,
                name: schema.product.name,
                ownerClerkId: schema.product.ownerClerkId,
              })
              .from(schema.product)
              .where(eq(schema.product.id, input.productId))
              .limit(1)
              .for("update");
            if (!product) throw new Error("Product does not exist.");
            const approvalStatus = nextApprovalStatus(
              product.approvalStatus,
              input.action,
            );
            const [actorUser] = await tx
              .select({ id: schema.user.id, username: schema.user.username })
              .from(schema.user)
              .where(eq(schema.user.clerkId, input.actor.clerkId))
              .limit(1);
            if (!actorUser) throw new Error("Product does not exist.");
            const [ownerUser] = product.ownerClerkId
              ? await tx
                  .select({ id: schema.user.id })
                  .from(schema.user)
                  .where(eq(schema.user.clerkId, product.ownerClerkId))
                  .limit(1)
              : [];
            const occurredAt = new Date();
            await tx
              .update(schema.product)
              .set({
                approvalDecidedAt: occurredAt,
                approvalDecisionReason: reason,
                approvalStatus,
              })
              .where(eq(schema.product.id, input.productId));
            await writeProductAdminAudit(audit, tx, {
              actor: input.actor,
              actorUser,
              after: {
                approvalStatus,
                approvalDecidedAt: occurredAt.toISOString(),
              },
              before: {
                approvalStatus: product.approvalStatus,
                approvalDecidedAt:
                  product.approvalDecidedAt?.toISOString() ?? null,
              },
              definition:
                input.action === "approve"
                  ? productAudit.productApproved
                  : input.action === "reject"
                    ? productAudit.productRejected
                    : productAudit.productApprovalReversed,
              occurredAt,
              ownerUserId: ownerUser?.id ?? null,
              reason,
              targetId: input.productId,
            });
            const notifiedClerkId = await notifyApprovalDecision(tx, {
              actorClerkId: input.actor.clerkId,
              name: product.name,
              ownerClerkId: product.ownerClerkId,
              reason,
              sendId: `approval:product:${input.productId}:${approvalStatus}:${occurredAt.toISOString()}`,
              status: approvalStatus,
              target: "product",
            });
            return { approvalStatus, notifiedClerkId };
          }),
        actorAttributes(input.actor.clerkId, { productId: input.productId }),
      );
    },
    /**
     * Deletes one unreferenced product, queues all its images, and audits atomically.
     *
     * @param input - Confirmed owner or authorized staff deletion.
     * @returns Whether deletion committed; referenced products remain unchanged.
     * @rejects When confirmation, authorization, validation, persistence, or auditing fails.
     */
    async deleteProduct(input) {
      if (input.confirmed !== true)
        throw new Error("Product deletion confirmation is required.");
      if (!users || !audit) throw new Error("Product audit is not configured.");
      return await loggedMutation(
        logger,
        loggerMessages.database.catalog.deleteProduct,
        async () =>
          await db.transaction(async (tx) => {
            await lockTarget(tx, { type: "product", id: input.productId });
            const [row] = await tx
              .select()
              .from(schema.product)
              .where(eq(schema.product.id, input.productId))
              .limit(1)
              .for("update");
            if (
              !row ||
              (row.ownerClerkId !== input.actor.clerkId &&
                !hasPermission(input.actor, "products.manage"))
            ) {
              throw new Error("Product does not exist.");
            }
            const reason = input.reason?.trim();
            if (
              (row.ownerClerkId !== input.actor.clerkId && !reason) ||
              (reason && reason.length > 1000)
            ) {
              throw new Error("A moderation reason is required.");
            }
            const [actorUser] = await tx
              .select({ id: schema.user.id, username: schema.user.username })
              .from(schema.user)
              .where(eq(schema.user.clerkId, input.actor.clerkId))
              .limit(1);
            if (!actorUser) throw new Error("Product does not exist.");
            const [ownerUser] = row.ownerClerkId
              ? await tx
                  .select({ id: schema.user.id })
                  .from(schema.user)
                  .where(eq(schema.user.clerkId, row.ownerClerkId))
                  .limit(1)
              : [];
            // FK writers lock these child keys, not necessarily the parent product.
            await tx
              .select({ id: schema.productDetailSpinner.id })
              .from(schema.productDetailSpinner)
              .where(eq(schema.productDetailSpinner.id, row.id))
              .for("update");
            await tx
              .select({ id: schema.productDetailSpinnerButton.id })
              .from(schema.productDetailSpinnerButton)
              .where(eq(schema.productDetailSpinnerButton.id, row.id))
              .for("update");
            for (const subtype of [
              schema.productDetailFountainPen,
              schema.productDetailNib,
              schema.productDetailSlider,
              schema.productDetailSliderPlate,
              schema.productDetailSliderInsert,
            ]) {
              await tx
                .select({ id: subtype.id })
                .from(subtype)
                .where(eq(subtype.id, row.id))
                .for("update");
            }
            const finishes = await tx
              .select({ id: schema.finishOption.id })
              .from(schema.finishOption)
              .where(eq(schema.finishOption.productId, row.id))
              .orderBy(asc(schema.finishOption.id))
              .for("update");
            const references = await tx.execute(sql`
            select 1 from collection_detail_spinner where product_spinner_id = ${row.id}
            union all select 1 from collection_detail_spinner_button where product_spinner_button_id = ${row.id}
            union all select 1 from product_detail_spinner where compatible_button_id = ${row.id}
            union all select 1 from product_detail_slider where included_plate_product_id = ${row.id}
            union all select 1 from product_detail_slider where included_insert_product_id = ${row.id}
            union all select 1 from finish_option selected join finish_option source on source.id = selected.source_product_finish_option_id where source.product_id = ${row.id}
            union all select 1 from collection_detail_fountain_pen where product_fountain_pen_id = ${row.id}
            union all select 1 from collection_detail_nib where product_nib_id = ${row.id}
            union all select 1 from product_detail_fountain_pen where default_nib_product_id = ${row.id}
            union all select 1 from fountain_pen_section_option where default_nib_product_id = ${row.id}
            union all select 1 from fountain_pen_compatible_nib where nib_product_id = ${row.id}
            union all select 1 from fountain_pen_section_compatible_nib where nib_product_id = ${row.id}
            limit 1`);
            if (references.rows.length) return false;
            const product = (
              await queryProducts(tx, undefined, row.slug, input.actor)
            ).find(({ id }) => id === row.id);
            if (!product) failProductLoad();
            const images = await tx
              .select({
                id: schema.productImage.id,
                position: schema.productImage.position,
                fileName: schema.productImage.fileName,
                contentType: schema.productImage.contentType,
                size: schema.productImage.size,
                sha256: schema.productImage.sha256,
                storageProvider: schema.productImage.storageProvider,
                objectPath: schema.productImage.objectPath,
                deletedAt: schema.productImage.deletedAt,
              })
              .from(schema.productImage)
              .where(eq(schema.productImage.productId, row.id))
              .orderBy(asc(schema.productImage.id));
            await queueObjectDeletions(
              tx,
              images.map(({ objectPath }) => objectPath),
            );
            await tx
              .delete(schema.product)
              .where(eq(schema.product.id, row.id));
            await writeProductAudit(audit, tx, {
              actor: input.actor,
              actorUser,
              before: {
                ...productAuditState(product),
                approvalStatus: row.approvalStatus,
                approvalDecidedAt: row.approvalDecidedAt?.toISOString() ?? null,
                createdAt: row.createdAt.toISOString(),
                updatedAt: row.updatedAt.toISOString(),
                images: images.map((image) => ({
                  ...image,
                  deletedAt: image.deletedAt?.toISOString() ?? null,
                })),
              },
              after: {
                deleted: true,
                queuedImageCount: new Set(
                  images.map(({ objectPath }) => objectPath),
                ).size,
                deletedFinishOptionCount: finishes.length,
              },
              definition: productAudit.productDeleted,
              ownerClerkId: row.ownerClerkId,
              ownerUserId: ownerUser?.id ?? null,
              reason,
              targetId: row.id,
            });
            return true;
          }),
        actorAttributes(input.actor.clerkId, { productId: input.productId }),
      );
    },
    /**
     * Lists makers.
     *
     * @returns Matching makers.
     * @rejects When the database query fails.
     */
    async listMakers() {
      return (await queryMakerProfiles(db, false)).map(toPublicMaker);
    },
    /**
     * Returns one public maker profile with public products and collection items.
     *
     * @param slug - Stable maker slug.
     * @returns Public detail for the matching maker, or `null` when absent.
     * @rejects When maker or catalog data cannot be queried.
     */
    async getPublicMakerDetail(slug) {
      const stored = (await queryMakerProfiles(db, false)).find(
        (candidate) => candidate.slug === slug,
      );
      if (!stored) return null;
      const maker = toPublicMaker(stored);
      const [products, collectionItems] = await Promise.all([
        queryProducts(db),
        queryOwnedItems(db, undefined, undefined, {
          makerId: maker.id,
          publicOnly: true,
        }),
      ]);
      return {
        ...maker,
        collectionItems: [
          ...new Map(
            collectionItems.map((item) => [item.collectionItemId, item]),
          ).values(),
        ],
        products: products.filter((product) => product.makerId === maker.id),
      };
    },
    /**
     * Lists located makers for the public maker map.
     *
     * @returns Name-sorted pins with rounded coordinates.
     * @rejects When the database query fails.
     */
    async listPublicMakerPins() {
      const result = await db.execute<
        Omit<PublicMakerPin, "latitude" | "longitude"> & {
          /** Stored latitude. */
          latitude: number;
          /** Stored longitude. */
          longitude: number;
        }
      >(sql`
        with pin_types as (
          select distinct product.maker_id, product_types.slug, product_types.name
          from product
          join product_types on product_types.id = product.product_type_id
          where product.approval_status = 'approved'
            and not product.is_private
            and not product_types.is_part_or_accessory
        )
        select makers.id, makers.slug, makers.name,
          makers.address_city as city,
          makers.address_region as region,
          makers.address_country_code as "countryCode",
          makers.latitude, makers.longitude,
          coalesce(
            (select json_agg(pin_types.slug order by pin_types.name, pin_types.slug)
              from pin_types where pin_types.maker_id = makers.id),
            '[]'
          ) as "productTypes"
        from makers
        where makers.latitude is not null
        order by lower(makers.name), makers.id
      `);
      return result.rows.map((row) => ({
        ...row,
        latitude: Math.round(row.latitude * 100) / 100,
        longitude: Math.round(row.longitude * 100) / 100,
      }));
    },
    /**
     * Lists public maker directory summaries.
     *
     * @returns Name-sorted maker summaries with visibility-filtered counts.
     * @rejects When the database query fails.
     */
    async listPublicMakers() {
      const result = await db.execute<
        {
          /** Public collection-item count. */
          collectionItemCount: number | string;
          /** Optional Markdown description. */
          description: string | null;
          /** Lead image content type. */
          imageContentType: string | null;
          /** Lead image creation time. */
          imageCreatedAt: Date | null;
          /** Lead image filename. */
          imageFileName: string | null;
          /** Lead image identifier. */
          imageId: number | string | null;
          /** Lead image object path. */
          imageObjectPath: string | null;
          /** Lead image position. */
          imagePosition: number | null;
          /** Lead image size in bytes. */
          imageSize: number | null;
          /** Lead image URL. */
          imageUrl: string | null;
          /** Maker identifier. */
          id: number | string;
          /** Maker display name. */
          name: string;
          /** Public product count. */
          productCount: number | string;
          /** Optional maker website. */
          rootUrl: string | null;
          /** Stable maker slug. */
          slug: string;
        } & Omit<
          MakerProfileRow,
          "description" | "id" | "name" | "rootUrl" | "slug"
        >
      >(sql`
        with public_products as (
          select product.id, product.maker_id
          from product
          where product.approval_status = 'approved'
            and not product.is_private
        ), product_counts as (
          select maker_id, count(distinct id)::int as product_count
          from public_products
          group by maker_id
        ), public_items as (
          select distinct collection_item.id, public_products.maker_id
          from collection_item
          join user_collection
            on user_collection.id = collection_item.collection_id
          left join collection_detail_spinner
            on collection_detail_spinner.id = collection_item.id
          left join collection_detail_spinner_button
            on collection_detail_spinner_button.id = collection_item.id
          join public_products
            on public_products.id = coalesce(
              collection_detail_spinner.product_spinner_id,
              collection_detail_spinner_button.product_spinner_button_id
            )
          where collection_item.owned
            and collection_item.sold_at is null
            and collection_item.approval_status = 'approved'
            and not collection_item.is_private
            and not user_collection.is_private
        ), item_counts as (
          select maker_id, count(distinct id)::int as item_count
          from public_items
          group by maker_id
        )
        select makers.id, makers.name, makers.slug,
          makers.root_url as "rootUrl",
          makers.description,
          makers.phone,
          makers.address_street as "addressStreet",
          makers.address_city as "addressCity",
          makers.address_region as "addressRegion",
          makers.address_postal_code as "addressPostalCode",
          makers.address_country_code as "addressCountryCode",
          makers.latitude,
          makers.longitude,
          coalesce(product_counts.product_count, 0)::int as "productCount",
          coalesce(item_counts.item_count, 0)::int as "collectionItemCount",
          lead_image.id as "imageId",
          lead_image.file_name as "imageFileName",
          lead_image.content_type as "imageContentType",
          lead_image.size as "imageSize",
          lead_image.object_path as "imageObjectPath",
          lead_image.url as "imageUrl",
          lead_image.position as "imagePosition",
          lead_image.created_at as "imageCreatedAt"
        from makers
        left join product_counts on product_counts.maker_id = makers.id
        left join item_counts on item_counts.maker_id = makers.id
        left join lateral (
          select maker_image.*
          from maker_image
          where maker_image.maker_id = makers.id
            and maker_image.kind = 'gallery'
            and maker_image.deleted_at is null
          order by maker_image.position, maker_image.id
          limit 1
        ) lead_image on true
        order by lower(makers.name), makers.id
      `);
      return result.rows.map((row) => ({
        ...toPublicMaker(toCatalogMakerProfile({ ...row, id: Number(row.id) })),
        collectionItemCount: Number(row.collectionItemCount),
        images:
          row.imageId === null
            ? []
            : [
                {
                  contentType: row.imageContentType ?? "image/jpeg",
                  createdAt: row.imageCreatedAt ?? new Date(0),
                  deletedAt: null,
                  deletedByClerkId: null,
                  deletedByRole: null,
                  fileName: row.imageFileName ?? "maker",
                  id: Number(row.imageId),
                  objectPath: row.imageObjectPath ?? "",
                  position: row.imagePosition ?? 0,
                  size: row.imageSize ?? 0,
                  url: row.imageUrl ?? "",
                },
              ],
        productCount: Number(row.productCount),
      }));
    },
    /**
     * Lists maker profiles for an authorized product manager.
     *
     * @param actor - Authenticated administrator.
     * @returns Name-sorted maker profiles.
     * @rejects When authorization or persistence fails.
     */
    async listMakersForAdmin(actor) {
      if (!hasPermission(actor, "products.manage"))
        throw new Error("Product does not exist.");
      return await queryMakerProfiles(db, true);
    },
    /**
     * Returns one maker profile to an authorized product manager.
     *
     * @param input - Maker identifier and authenticated administrator.
     * @returns The matching maker, or `null` when it does not exist.
     * @rejects When authorization or persistence fails.
     */
    async getMakerForAdmin(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Product does not exist.");
      const [maker] = await queryMakerProfiles(db, true, input.makerId);
      return maker ?? null;
    },
    /**
     * Lists color effects.
     *
     * @returns Matching color effects.
     * @rejects When the database query or operation logging fails.
     */
    async listColorEffects() {
      return await logger.operation(
        loggerMessages.database.catalog.listColorEffects,
        async () =>
          await db
            .select({
              id: schema.colorEffect.id,
              name: schema.colorEffect.name,
              slug: schema.colorEffect.slug,
            })
            .from(schema.colorEffect)
            .orderBy(asc(schema.colorEffect.name)),
      );
    },
    /**
     * Lists maker-scoped terminology aliases ordered by label.
     *
     * @returns Registered terminology aliases.
     */
    async listTerminologyAliases() {
      return await logger.operation(
        loggerMessages.database.catalog.listTerminologyAliases,
        async () => {
          const rows = await db
            .select({
              canonicalKey: schema.catalogTerminologyConcept.key,
              canonicalNamespace:
                schema.catalogTerminologyAlias.canonicalNamespace,
              createdAt: schema.catalogTerminologyAlias.createdAt,
              id: schema.catalogTerminologyAlias.id,
              isPreferred: schema.catalogTerminologyAlias.isPreferred,
              label: schema.catalogTerminologyAlias.label,
              makerId: schema.catalogTerminologyAlias.makerId,
              makerName: schema.maker.name,
              normalizedValue: schema.catalogTerminologyAlias.normalizedValue,
              updatedAt: schema.catalogTerminologyAlias.updatedAt,
            })
            .from(schema.catalogTerminologyAlias)
            .innerJoin(
              schema.catalogTerminologyConcept,
              eq(
                schema.catalogTerminologyAlias.conceptId,
                schema.catalogTerminologyConcept.id,
              ),
            )
            .innerJoin(
              schema.maker,
              eq(schema.catalogTerminologyAlias.makerId, schema.maker.id),
            )
            .where(
              eq(
                schema.catalogTerminologyAlias.canonicalNamespace,
                "product-type",
              ),
            )
            .orderBy(
              asc(schema.catalogTerminologyAlias.label),
              asc(schema.maker.name),
            );
          return rows.map((row) => {
            if (row.makerId === null)
              throw new Error("Maker-scoped terminology alias lost its maker.");
            return {
              ...row,
              canonicalKey: catalogProductType(row.canonicalKey),
              canonicalNamespace: "product-type" as const,
              makerId: row.makerId,
            };
          });
        },
      );
    },
    /**
     * Lists colors.
     *
     * @returns Matching colors.
     * @rejects When the database query or operation logging fails.
     */
    async listColors() {
      return await logger.operation(
        loggerMessages.database.catalog.listColors,
        async () =>
          await db
            .select({
              hex: schema.color.hex,
              id: schema.color.id,
              name: schema.color.name,
              slug: schema.color.slug,
            })
            .from(schema.color)
            .orderBy(asc(schema.color.name)),
      );
    },
    /**
     * Lists finishes.
     *
     * @returns Matching finishes.
     * @rejects When the database query or operation logging fails.
     */
    async listFinishes() {
      return await logger.operation(
        loggerMessages.database.catalog.listFinishes,
        async () =>
          await db
            .select({
              id: schema.finish.id,
              name: schema.finish.name,
              slug: schema.finish.slug,
            })
            .from(schema.finish)
            .orderBy(asc(schema.finish.name)),
      );
    },
    /**
     * Lists materials.
     *
     * @returns Matching materials.
     * @rejects When the database query fails.
     */
    /**
     * Moves an image within its general material, preserving storage ownership.
     *
     * @param input - Image, destination scope, and administrator.
     * @returns Completion after the audited scope move.
     * @rejects When validation, authorization, auditing, or persistence fails.
     */
    async moveMaterialImage(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("error.forbidden");
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      await logger.operation(
        loggerMessages.database.catalog.moveMaterialImage,
        async () =>
          await db.transaction(async (tx) => {
            const target = { type: "material" as const, id: input.materialId };
            await lockTarget(tx, target);
            await assertMaterialScope(tx, target, input.materialSpecificId);
            const [image] = await tx
              .select()
              .from(schema.materialImage)
              .where(
                and(
                  eq(schema.materialImage.id, input.imageId),
                  eq(schema.materialImage.materialId, input.materialId),
                ),
              );
            if (!image) throw new Error("error.generic");
            if (image.materialSpecificId === input.materialSpecificId) return;
            const destination = await tx
              .select()
              .from(schema.materialImage)
              .where(
                and(
                  eq(schema.materialImage.materialId, input.materialId),
                  sql`${schema.materialImage.materialSpecificId} is not distinct from ${input.materialSpecificId}`,
                ),
              );
            if (destination.some(({ sha256 }) => sha256 === image.sha256))
              throw new Error(
                "web.materials.validation.duplicateAtDestination",
              );
            await tx
              .update(schema.materialImage)
              .set({
                materialSpecificId: input.materialSpecificId,
                position:
                  Math.max(-1, ...destination.map(({ position }) => position)) +
                  1,
              })
              .where(eq(schema.materialImage.id, image.id));
            if (dependencies && actorUser)
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                before: {
                  imageId: image.id,
                  materialId: image.materialId,
                  materialSpecificId: image.materialSpecificId,
                },
                after: {
                  imageId: image.id,
                  materialId: image.materialId,
                  materialSpecificId: input.materialSpecificId,
                },
                definition: productAudit.materialImageMoved,
                targetId: input.materialId,
              });
          }),
        actorAttributes(input.actor.clerkId, {
          materialId: input.materialId,
          imageId: input.imageId,
        }),
      );
    },
    /**
     * Reorders only active images inside an exact material scope.
     *
     * @param input - Material scope, complete active order, and administrator.
     * @rejects When validation, authorization, auditing, or persistence fails.
     */
    async reorderMaterialImages(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("error.forbidden");
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      await logger.operation(
        loggerMessages.database.catalog.reorderMaterialImages,
        async () =>
          await db.transaction(async (tx) => {
            const target = { type: "material" as const, id: input.materialId };
            await lockTarget(tx, target);
            await assertMaterialScope(tx, target, input.materialSpecificId);
            const images = await tx
              .select()
              .from(schema.materialImage)
              .where(
                and(
                  eq(schema.materialImage.materialId, input.materialId),
                  isNull(schema.materialImage.deletedAt),
                  sql`${schema.materialImage.materialSpecificId} is not distinct from ${input.materialSpecificId}`,
                ),
              )
              .orderBy(
                asc(schema.materialImage.position),
                asc(schema.materialImage.id),
              );
            if (
              new Set(input.imageIds).size !== images.length ||
              input.imageIds.length !== images.length ||
              images.some(({ id }) => !input.imageIds.includes(id))
            )
              throw new Error("error.generic");
            for (const [position, id] of input.imageIds.entries())
              await tx
                .update(schema.materialImage)
                .set({ position })
                .where(eq(schema.materialImage.id, id));
            if (dependencies && actorUser)
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                before: {
                  imageIds: images.map(({ id }) => id),
                  materialSpecificId: input.materialSpecificId,
                },
                after: {
                  imageIds: input.imageIds,
                  materialSpecificId: input.materialSpecificId,
                },
                definition: productAudit.materialImagesReordered,
                targetId: input.materialId,
              });
          }),
        actorAttributes(input.actor.clerkId, { materialId: input.materialId }),
      );
    },
    /**
     * Lists canonical alloys and grades for catalog selectors.
     * @returns Name-sorted canonical specifics.
     */
    async listMaterialSpecifics() {
      return await queryMaterialSpecifics(db);
    },
    /**
     * Creates or edits a specific under its immutable parent with audited state.
     *
     * @param input - Parent context, specific content, and administrator.
     * @returns Saved canonical alloy or grade.
     * @rejects When validation, authorization, auditing, or persistence fails.
     */
    async saveMaterialSpecific(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("error.forbidden");
      const values = normalizeMaterialWrite(input);
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      return await logger.operation(
        loggerMessages.database.catalog.saveMaterialSpecific,
        async () =>
          await db.transaction(async (tx) => {
            const [parent] = await tx
              .select()
              .from(schema.material)
              .where(eq(schema.material.id, input.materialId))
              .for("update");
            if (!parent)
              throw new Error("web.materials.validation.invalidSpecific");
            if (parent.name.trim().toLowerCase() === values.name.toLowerCase())
              throw new Error("web.materials.validation.parentNameConflict");
            const specifics = await queryMaterialSpecifics(
              tx,
              input.materialId,
            );
            const before = specifics.find(({ id }) => id === input.specificId);
            if (input.specificId && !before)
              throw new Error("web.materials.validation.invalidSpecific");
            if (
              specifics.some(
                ({ id, name }) =>
                  id !== input.specificId &&
                  name.trim().toLowerCase() === values.name.toLowerCase(),
              )
            )
              throw new Error("web.materials.validation.duplicateSpecific");
            const slug =
              !before || input.updateSlug ? slugify(values.name) : before.slug;
            if (
              !slug ||
              specifics.some(
                ({ id, slug: existing }) =>
                  id !== input.specificId && existing === slug,
              )
            )
              throw new Error("web.materials.validation.slugCollision");
            const write = { ...values, slug, updatedAt: new Date() };
            const [after] = before
              ? await tx
                  .update(schema.materialSpecific)
                  .set(write)
                  .where(eq(schema.materialSpecific.id, before.id))
                  .returning()
              : await tx
                  .insert(schema.materialSpecific)
                  .values({ ...write, materialId: input.materialId })
                  .returning();
            if (!after) throw new Error("error.generic");
            if (dependencies && actorUser)
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                before,
                after: {
                  id: after.id,
                  materialId: after.materialId,
                  name: after.name,
                  slug: after.slug,
                  description: after.description,
                },
                definition: before
                  ? productAudit.materialSpecificUpdated
                  : productAudit.materialSpecificCreated,
                targetId: after.id,
              });
            return after;
          }),
        actorAttributes(input.actor.clerkId, {
          materialId: input.materialId,
          specificId: input.specificId,
        }),
      );
    },
    /**
     * Lists general materials for catalog selectors.
     * @returns Name-sorted general materials.
     */
    async listMaterials() {
      return await db
        .select({
          id: schema.material.id,
          name: schema.material.name,
          slug: schema.material.slug,
        })
        .from(schema.material)
        .orderBy(asc(schema.material.name));
    },
    /**
     * Lists all materials with public product and collection-item counts.
     *
     * @returns Name-sorted material summaries.
     * @rejects When material, image, or count queries fail.
     */
    async listPublicMaterials() {
      return await queryPublicMaterialSummaries(db);
    },
    /**
     * Loads general or exact-specific public products, canonical items, and images.
     *
     * @param materialSlug - Stable material route slug.
     * @param materialSpecificSlug - Optional child slug within this material.
     * @returns Material detail, or `null` when no material matches.
     * @rejects When material or related catalog queries fail.
     */
    async getPublicMaterial(materialSlug, materialSpecificSlug) {
      const [material] = await db
        .select({
          description: schema.material.description,
          id: schema.material.id,
          name: schema.material.name,
          slug: schema.material.slug,
        })
        .from(schema.material)
        .where(eq(schema.material.slug, materialSlug))
        .limit(1);
      if (!material) return null;

      const specific =
        materialSpecificSlug === undefined
          ? null
          : (await queryMaterialSpecifics(db, material.id)).find(
              ({ slug }) => slug === materialSpecificSlug,
            );
      if (specific === undefined) return null;
      const [summaries, storedImages, products, collectionItems] =
        await Promise.all([
          queryPublicMaterialSummaries(db, material.id),
          queryMaterialImages(db, material.id),
          queryPublicMaterialProducts(db, material.id, specific?.id),
          queryOwnedItems(db, undefined, undefined, {
            materialId: material.id,
            materialSpecificId: specific?.id,
            publicOnly: true,
          }),
        ]);
      const general = summaries[0];
      if (!general) return null;
      const summary = specific
        ? general.specifics.find(({ id }) => id === specific.id)
        : general;
      if (!summary) return null;
      const names = new Map(
        general.specifics.map(({ id, name }) => [id, name]),
      );
      const images = storedImages
        .filter(
          ({ deletedAt, materialSpecificId }) =>
            deletedAt === null &&
            (!specific || materialSpecificId === specific.id),
        )
        .sort((a, b) => {
          if (a.materialSpecificId !== b.materialSpecificId) {
            if (a.materialSpecificId === null) return -1;
            if (b.materialSpecificId === null) return 1;
            return (names.get(a.materialSpecificId) ?? "").localeCompare(
              names.get(b.materialSpecificId) ?? "",
            );
          }
          return a.position - b.position || a.id - b.id;
        });
      return {
        ...material,
        collectionItemCount: collectionItems.length,
        productCount: products.length,
        leadImage: summary.leadImage,
        collectionItems,
        description: specific?.description || material.description,
        images,
        products,
        specific,
        specifics: specific
          ? []
          : general.specifics.filter(
              ({ productCount, collectionItemCount, leadImage }) =>
                productCount > 0 ||
                collectionItemCount > 0 ||
                leadImage !== null,
            ),
      };
    },
    /**
     * Lists material content for product administrators.
     *
     * @param actor - Administrator requesting material content.
     * @returns Materials without image payloads.
     * @rejects When authorization or persistence fails.
     */
    async listAdminMaterials(actor) {
      if (!hasPermission(actor, "products.manage"))
        throw new Error("Material does not exist.");
      return await logger.operation(
        loggerMessages.database.catalog.listAdminMaterials,
        async () => await queryAdminMaterialRows(db),
        actorAttributes(actor.clerkId),
      );
    },
    /**
     * Loads one material for product administration.
     *
     * @param materialId - Material identifier.
     * @param actor - Administrator requesting material content.
     * @returns Matching material, or `null` when no row exists.
     * @rejects When authorization or persistence fails.
     */
    async getAdminMaterial(materialId, actor) {
      if (!hasPermission(actor, "products.manage"))
        throw new Error("Material does not exist.");
      return await logger.operation(
        loggerMessages.database.catalog.getAdminMaterial,
        async () => {
          const material = (await queryAdminMaterialRows(db, materialId))[0];
          return material
            ? {
                ...material,
                images: await queryMaterialImages(db, material.id),
                specifics: await queryMaterialSpecifics(db, material.id),
              }
            : null;
        },
        actorAttributes(actor.clerkId, { materialId }),
      );
    },
    /**
     * Lists patterns.
     *
     * @returns Matching patterns.
     * @rejects When the database query or operation logging fails.
     */
    async listPatterns() {
      return await logger.operation(
        loggerMessages.database.catalog.listPatterns,
        async () =>
          await db
            .select({
              id: schema.pattern.id,
              name: schema.pattern.name,
              slug: schema.pattern.slug,
            })
            .from(schema.pattern)
            .orderBy(asc(schema.pattern.name)),
      );
    },
    /**
     * Lists canonical Pen mechanism types.
     *
     * @returns Matching mechanism lookups.
     * @rejects When the database query or operation logging fails.
     */
    async listMechanisms() {
      return await logger.operation(
        loggerMessages.database.catalog.listMechanisms,
        async () =>
          await db
            .select({
              id: schema.mechanism.id,
              name: schema.mechanism.name,
              slug: schema.mechanism.slug,
            })
            .from(schema.mechanism)
            .orderBy(asc(schema.mechanism.name)),
      );
    },
    /**
     * Lists canonical refill compatibility groups.
     *
     * @returns Matching compatibility-group lookups.
     */
    async listRefillCompatibilityGroups() {
      return await logger.operation(
        loggerMessages.database.catalog.listRefillCompatibilityGroups,
        async () =>
          await db
            .select({
              id: schema.refillCompatibilityGroup.id,
              name: schema.catalogTerminologyConcept.canonicalLabelFallback,
              slug: schema.catalogTerminologyConcept.key,
            })
            .from(schema.refillCompatibilityGroup)
            .innerJoin(
              schema.catalogTerminologyConcept,
              eq(
                schema.refillCompatibilityGroup.conceptId,
                schema.catalogTerminologyConcept.id,
              ),
            )
            .orderBy(
              asc(schema.catalogTerminologyConcept.canonicalLabelFallback),
            ),
      );
    },
    /**
     * Lists lookups and direct relationships available to the Pens admin editor.
     *
     * @param actor - Authenticated catalog manager.
     * @returns Pens administration lookups and direct relationships.
     * @rejects When the actor cannot manage products.
     */
    async listPensAdminOptions(actor) {
      if (!hasPermission(actor, "products.manage"))
        throw new Error("Product does not exist.");
      return await logger.operation(
        loggerMessages.database.catalog.listPensAdminOptions,
        async () => {
          const [
            tipStyles,
            inkColors,
            compatibilityGroups,
            compatibilityMemberships,
            compatibilityAssertions,
            compatibilityGroupConcepts,
            offeringRows,
          ] = await Promise.all([
            db
              .select({
                id: schema.refillTipStyle.id,
                name: schema.refillTipStyle.name,
                slug: schema.refillTipStyle.slug,
              })
              .from(schema.refillTipStyle)
              .orderBy(asc(schema.refillTipStyle.name)),
            db
              .select({
                id: schema.refillInkColor.id,
                name: schema.refillInkColor.name,
                slug: schema.refillInkColor.slug,
              })
              .from(schema.refillInkColor)
              .orderBy(asc(schema.refillInkColor.name)),
            db
              .select({
                id: schema.refillCompatibilityGroup.id,
                name: schema.catalogTerminologyConcept.canonicalLabelFallback,
                slug: schema.catalogTerminologyConcept.key,
              })
              .from(schema.refillCompatibilityGroup)
              .innerJoin(
                schema.catalogTerminologyConcept,
                eq(
                  schema.refillCompatibilityGroup.conceptId,
                  schema.catalogTerminologyConcept.id,
                ),
              )
              .orderBy(
                asc(schema.catalogTerminologyConcept.canonicalLabelFallback),
              ),
            db
              .select({
                groupId: schema.refillCompatibilityGroupMembership.groupId,
                id: schema.refillCompatibilityGroupMembership.id,
                refillProductId:
                  schema.refillCompatibilityGroupMembership.refillProductId,
              })
              .from(schema.refillCompatibilityGroupMembership),
            db
              .select({
                id: schema.refillCompatibilityAssertion.id,
                penProductId: schema.refillCompatibilityAssertion.penProductId,
                targetGroupId:
                  schema.refillCompatibilityAssertion.targetGroupId,
                targetRefillProductId:
                  schema.refillCompatibilityAssertion.targetRefillProductId,
              })
              .from(schema.refillCompatibilityAssertion),
            db
              .select({
                id: schema.catalogTerminologyConcept.id,
                name: schema.catalogTerminologyConcept.canonicalLabelFallback,
                slug: schema.catalogTerminologyConcept.key,
              })
              .from(schema.catalogTerminologyConcept)
              .where(
                eq(
                  schema.catalogTerminologyConcept.namespace,
                  "refill-compatibility-group",
                ),
              )
              .orderBy(
                asc(schema.catalogTerminologyConcept.canonicalLabelFallback),
              ),
            db
              .select({
                id: schema.refillOffering.id,
                inkColor: schema.refillInkColor.name,
                refillModel: schema.productDetailRefill.model,
                refillProductId: schema.refillOffering.refillProductId,
                tipSize: schema.refillOffering.tipSize,
                tipStyle: schema.refillTipStyle.name,
              })
              .from(schema.refillOffering)
              .innerJoin(
                schema.productDetailRefill,
                eq(
                  schema.refillOffering.refillProductId,
                  schema.productDetailRefill.id,
                ),
              )
              .innerJoin(
                schema.refillInkColor,
                eq(schema.refillOffering.inkColorId, schema.refillInkColor.id),
              )
              .innerJoin(
                schema.refillTipStyle,
                eq(schema.refillOffering.tipStyleId, schema.refillTipStyle.id),
              )
              .orderBy(asc(schema.productDetailRefill.model)),
          ]);
          return {
            compatibilityAssertions,
            compatibilityGroupConcepts,
            compatibilityGroups,
            compatibilityMemberships,
            inkColors,
            offerings: offeringRows.map((offering) => ({
              id: offering.id,
              name: `${offering.refillModel} · ${offering.tipSize} · ${offering.tipStyle} · ${offering.inkColor}`,
              refillProductId: offering.refillProductId,
            })),
            tipStyles,
          };
        },
      );
    },
    /**
     * Lists products.
     *
     * @param productTypeSlug - Product type slug.
     * @param viewer - Optional catalog viewer.
     * @returns Matching products.
     * @rejects When product data cannot be queried.
     */
    async listProducts(productTypeSlug, viewer) {
      return await queryProducts(db, productTypeSlug, undefined, viewer);
    },
    /**
     * Lists exact public catalog-product counts for primary product types.
     *
     * @returns Count-descending product-type Trends with stable identifiers.
     * @rejects When the database query fails.
     */
    async listPublicProductTypeTrends() {
      return await db
        .select({
          count: countDistinct(schema.product.id),
          productTypeId: schema.productType.id,
          productTypeName: schema.productType.name,
        })
        .from(schema.product)
        .innerJoin(
          schema.productType,
          eq(schema.product.productTypeId, schema.productType.id),
        )
        .where(
          and(
            eq(schema.product.approvalStatus, "approved"),
            eq(schema.product.isPrivate, false),
            eq(schema.productType.isPartOrAccessory, false),
          ),
        )
        .groupBy(schema.productType.id, schema.productType.name)
        .orderBy(
          desc(countDistinct(schema.product.id)),
          asc(schema.productType.name),
        );
    },
    /**
     * Lists reusable slider magnet presets by name.
     *
     * @returns Ordered reusable presets.
     */
    async listSliderMagnetPresets() {
      return await logger.operation(
        loggerMessages.database.catalog.listSliderMagnetPresets,
        async () =>
          await db
            .select({
              configuration: schema.sliderMagnetPreset.configuration,
              id: schema.sliderMagnetPreset.id,
              magnetLayout: schema.sliderMagnetPreset.magnetLayout,
              name: schema.sliderMagnetPreset.name,
            })
            .from(schema.sliderMagnetPreset)
            .orderBy(asc(schema.sliderMagnetPreset.name)),
      );
    },
    /**
     * Lists product types.
     *
     * @returns Matching product types.
     * @rejects When the database query fails.
     */
    async listProductTypes() {
      return await db
        .select({
          id: schema.productType.id,
          imageAlt: schema.productType.imageAlt,
          imageUrl: schema.productType.imageUrl,
          isPartOrAccessory: schema.productType.isPartOrAccessory,
          name: schema.productType.name,
          slug: schema.productType.slug,
        })
        .from(schema.productType)
        .orderBy(asc(schema.productType.name));
    },
    /**
     * Lists product types and their effective public Trends inclusion state.
     *
     * @returns Product types ordered by name; primary types are always included.
     * @rejects When the database query fails.
     */
    async listTrendsProductTypeConfigurations() {
      const rows = await db
        .select({
          id: schema.productType.id,
          includeInTrends: schema.productType.includeInTrends,
          isPartOrAccessory: schema.productType.isPartOrAccessory,
          name: schema.productType.name,
          slug: schema.productType.slug,
        })
        .from(schema.productType)
        .orderBy(asc(schema.productType.name));
      return rows.map((row) => ({
        ...row,
        includeInTrends: !row.isPartOrAccessory || row.includeInTrends,
      }));
    },
    /**
     * Changes whether a secondary product type appears in public Trends.
     *
     * @param input - Product type, desired inclusion state, and administrator.
     * @returns Updated Trends configuration.
     * @rejects When authorization, validation, persistence, auditing, or logging fails.
     */
    async setProductTypeTrendsInclusion(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Product type does not exist.");
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      return await loggedMutation(
        logger,
        loggerMessages.database.catalog.setProductTypeTrendsInclusion,
        () =>
          db.transaction(async (tx) => {
            const [before] = await tx
              .select({
                id: schema.productType.id,
                includeInTrends: schema.productType.includeInTrends,
                isPartOrAccessory: schema.productType.isPartOrAccessory,
                name: schema.productType.name,
                slug: schema.productType.slug,
              })
              .from(schema.productType)
              .where(eq(schema.productType.id, input.productTypeId))
              .limit(1);
            if (!before?.isPartOrAccessory)
              throw new Error("Product type does not exist.");
            const [after] = await tx
              .update(schema.productType)
              .set({
                includeInTrends: input.includeInTrends,
                updatedAt: new Date(),
              })
              .where(eq(schema.productType.id, input.productTypeId))
              .returning({
                id: schema.productType.id,
                includeInTrends: schema.productType.includeInTrends,
                isPartOrAccessory: schema.productType.isPartOrAccessory,
                name: schema.productType.name,
                slug: schema.productType.slug,
              });
            if (!after) throw new Error("Product type does not exist.");
            if (dependencies && actorUser)
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: { includeInTrends: after.includeInTrends },
                before: { includeInTrends: before.includeInTrends },
                definition: productAudit.productTypeTrendsInclusionChanged,
                targetId: input.productTypeId,
              });
            return after;
          }),
        actorAttributes(input.actor.clerkId, {
          productTypeId: input.productTypeId,
        }),
      );
    },
    /**
     * Changes whether a product type belongs in Parts and Accessories.
     *
     * @param input - Product type, desired classification, and administrator.
     * @returns Updated product-type summary.
     * @rejects When authorization, persistence, auditing, or logging fails.
     */
    async setProductTypePartOrAccessory(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Product type does not exist.");
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      return await loggedMutation(
        logger,
        loggerMessages.database.catalog.setProductTypePartOrAccessory,
        () =>
          db.transaction(async (tx) => {
            const [before] = await tx
              .select({
                id: schema.productType.id,
                imageAlt: schema.productType.imageAlt,
                imageUrl: schema.productType.imageUrl,
                isPartOrAccessory: schema.productType.isPartOrAccessory,
                name: schema.productType.name,
                slug: schema.productType.slug,
              })
              .from(schema.productType)
              .where(eq(schema.productType.id, input.productTypeId))
              .limit(1);
            if (!before) throw new Error("Product type does not exist.");
            const [after] = await tx
              .update(schema.productType)
              .set({
                isPartOrAccessory: input.isPartOrAccessory,
                updatedAt: new Date(),
              })
              .where(eq(schema.productType.id, input.productTypeId))
              .returning({
                id: schema.productType.id,
                imageAlt: schema.productType.imageAlt,
                imageUrl: schema.productType.imageUrl,
                isPartOrAccessory: schema.productType.isPartOrAccessory,
                name: schema.productType.name,
                slug: schema.productType.slug,
              });
            if (!after) throw new Error("Product type does not exist.");
            if (dependencies && actorUser)
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: {
                  isPartOrAccessory: after.isPartOrAccessory,
                },
                before: {
                  isPartOrAccessory: before.isPartOrAccessory,
                },
                definition: productAudit.productTypeClassificationChanged,
                targetId: input.productTypeId,
              });
            return after;
          }),
        actorAttributes(input.actor.clerkId, {
          productTypeId: input.productTypeId,
        }),
      );
    },
    /**
     * Finds visible products of the same type and maker whose names share most words with a proposed name.
     *
     * @param input - Proposed name, product type, maker, product to skip, and viewer.
     * @returns Up to five likely duplicates, best match first.
     * @rejects When the database query fails.
     */
    async findSimilarProducts({
      exceptProductId,
      makerId,
      name,
      productTypeSlug,
      viewer,
    }) {
      // Eight words keep the per-row regex work bounded for very long names.
      const words = [
        ...new Set(name.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []),
      ].slice(0, 8);
      if (words.length === 0) return [];
      // Drizzle inlines nested SQL without brackets, so wrap the sum before `* 2`.
      const matches = sql<number>`(${sql.join(
        words.map(
          (word) => sql<number>`case when ${word} = any(regexp_split_to_array(
            lower(${schema.product.name}), '[^[:alnum:]]+'
          )) then 1 else 0 end`,
        ),
        sql` + `,
      )})`;
      return await db
        .select({
          approvalStatus: schema.product.approvalStatus,
          id: schema.product.id,
          name: schema.product.name,
          slug: schema.product.slug,
        })
        .from(schema.product)
        .innerJoin(
          schema.productType,
          eq(schema.product.productTypeId, schema.productType.id),
        )
        .where(
          and(
            eq(schema.productType.slug, productTypeSlug),
            eq(schema.product.makerId, makerId),
            exceptProductId === undefined
              ? undefined
              : sql`${schema.product.id} <> ${exceptProductId}`,
            productVisibleTo(viewer),
            // At least half the proposed words must appear in the name.
            sql`${matches} * 2 >= ${words.length}`,
          ),
        )
        .orderBy(desc(matches), schema.product.name, schema.product.id)
        .limit(5);
    },
    /**
     * Counts the products a user has created since a time.
     *
     * @param clerkId - Owner's Clerk user ID.
     * @param since - Earliest creation time to count.
     * @returns Number of products.
     * @rejects When the database query fails.
     */
    async countProductsCreatedSince(clerkId, since) {
      const [row] = await db
        .select({ count: count() })
        .from(schema.product)
        .where(
          and(
            eq(schema.product.ownerClerkId, clerkId),
            gte(schema.product.createdAt, since),
          ),
        );
      return row?.count ?? 0;
    },
    /**
     * Lists slugs.
     *
     * @param productTypeSlug - Product type slug.
     * @param exceptProductId - Except product identifier.
     * @returns Matching slugs.
     * @rejects When the database query fails.
     */
    async listSlugs(productTypeSlug, exceptProductId) {
      const conditions = [eq(schema.productType.slug, productTypeSlug)];
      if (exceptProductId !== undefined) {
        conditions.push(sql`${schema.product.id} <> ${exceptProductId}`);
      }
      const rows = await db
        .select({ slug: schema.product.slug })
        .from(schema.product)
        .innerJoin(
          schema.productType,
          eq(schema.product.productTypeId, schema.productType.id),
        )
        .where(and(...conditions));
      return rows.map(({ slug }) => slug);
    },
    /**
     * Lists image trash.
     *
     * @param input - Actor whose visible deleted images should be listed.
     * @returns Matching image trash.
     * @rejects When the database query fails.
     */
    async listImageTrash(input) {
      return await listCatalogImageTrash(db, input);
    },
    /**
     * Restores image.
     *
     * @param input - Actor, deleted image, target type, and optional moderation reason.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async restoreImage(input) {
      if (input.targetType === "material") {
        if (!hasPermission(input.actor, "products.manage"))
          throw new Error("Image does not exist.");
        const dependencies = requireProductAudit(users, audit);
        const actorUser = dependencies
          ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
          : null;
        await db.transaction(async (tx) => {
          const context = await materialImageContext(tx, input.imageId);
          await restoreCatalogImage(tx, input);
          if (dependencies && actorUser) {
            if (!context) throw new Error("Image does not exist.");
            await writeProductAdminAudit(dependencies.audit, tx, {
              actor: input.actor,
              actorUser,
              after: { deleted: false, imageId: input.imageId, ...context },
              before: { deleted: true, imageId: input.imageId, ...context },
              definition: productAudit.materialImageRestored,
              targetId: context.materialId,
            });
          }
        });
        return;
      }
      if (input.targetType === "maker") {
        const dependencies = requireProductAudit(users, audit);
        const actorUser = dependencies
          ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
          : null;
        await db.transaction(async (tx) => {
          const context = await makerImageContext(tx, input.imageId);
          const replacedLogoIds = await restoreCatalogImage(tx, input);
          if (dependencies && actorUser) {
            if (!context) throw new Error("Image does not exist.");
            await writeProductAdminAudit(dependencies.audit, tx, {
              actor: input.actor,
              actorUser,
              after: { deleted: false, imageId: input.imageId },
              before: { deleted: true, imageId: input.imageId },
              definition: productAudit.makerImageRestored,
              reason: input.reason,
              targetId: context.makerId,
            });
            // The restored logo retired its theme's current logo.
            for (const imageId of replacedLogoIds ?? [])
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: { deleted: true, imageId },
                before: { deleted: false, imageId },
                definition: productAudit.makerImageDeleted,
                reason: input.reason,
                targetId: context.makerId,
              });
          }
        });
        return;
      }
      if (input.targetType === "product") {
        const dependencies = requireProductAudit(users, audit);
        const actorUser = dependencies
          ? await dependencies.users.getByClerkId(input.actor.clerkId)
          : null;
        await db.transaction(async (tx) => {
          const context = dependencies
            ? await productImageContext(tx, input.imageId)
            : null;
          await restoreCatalogImage(tx, input);
          if (dependencies && actorUser) {
            if (!context) throw new Error("Image does not exist.");
            await writeProductAudit(dependencies.audit, tx, {
              actor: input.actor,
              actorUser,
              after: { deleted: false, imageId: input.imageId },
              before: { deleted: true, imageId: input.imageId },
              definition: productAudit.imageRestored,
              ownerClerkId: context.ownerClerkId,
              ownerUserId: context.ownerUserId,
              reason: input.reason,
              targetId: context.productId,
            });
          }
        });
        return;
      }
      const dependencies = requireCollectionAudit(
        users,
        audit,
        "collection_item",
      );
      if (!dependencies) throw new Error("Collection audit is not configured.");
      const actorUser = await dependencies.users.getByClerkId(
        input.actor.clerkId,
      );
      if (!actorUser) throw new Error("Image does not exist.");
      await db.transaction(async (tx) => {
        const context = await collectionItemImageContext(tx, input.imageId);
        await restoreCatalogImage(tx, input);
        if (!context) throw new Error("Image does not exist.");
        await writeCollectionAudit(dependencies.audit, tx, {
          actor: input.actor,
          actorUser,
          after: { deleted: false, imageId: input.imageId },
          before: { deleted: true, imageId: input.imageId },
          definition: collectionAudit.imageRestored,
          ownerUserId: context.ownerUserId,
          reason: input.reason,
          targetId: context.collectionItemId,
        });
      });
    },
    /**
     * Sets product visibility.
     *
     * @param input - Product visibility update and actor context.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async setVisibility(input) {
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      await db.transaction(async (tx) => {
        const [product] = await tx
          .select({
            isPrivate: schema.product.isPrivate,
            ownerClerkId: schema.product.ownerClerkId,
            ownerUserId: schema.user.id,
            privatedByClerkId: schema.product.privatedByClerkId,
          })
          .from(schema.product)
          .leftJoin(
            schema.user,
            eq(schema.product.ownerClerkId, schema.user.clerkId),
          )
          .where(eq(schema.product.id, input.productId))
          .limit(1);
        if (
          !product ||
          (product.ownerClerkId !== input.actor.clerkId &&
            !hasPermission(input.actor, "products.manage"))
        ) {
          throw new Error("Product does not exist.");
        }
        const actorIsModerating =
          product.ownerClerkId !== input.actor.clerkId &&
          hasPermission(input.actor, "products.manage");
        if (
          !input.isPrivate &&
          product.privatedByClerkId &&
          product.privatedByClerkId !== input.actor.clerkId &&
          !actorIsModerating
        ) {
          throw new Error("Product is private by an administrator.");
        }
        if (actorIsModerating && input.isPrivate && !input.reason?.trim()) {
          throw new Error("A privacy reason is required.");
        }
        await tx
          .update(schema.product)
          .set(
            privacyUpdate({
              actorClerkId: input.actor.clerkId,
              actorIsModerating,
              isPrivate: input.isPrivate,
              reason: input.reason,
              touchUpdatedAt: false,
            }),
          )
          .where(eq(schema.product.id, input.productId));
        if (dependencies && actorUser) {
          await writeProductAudit(dependencies.audit, tx, {
            actor: input.actor,
            actorUser,
            after: { isPrivate: input.isPrivate },
            before: { isPrivate: product.isPrivate },
            definition: productAudit.productVisibilityChanged,
            ownerClerkId: product.ownerClerkId,
            ownerUserId: product.ownerUserId,
            reason: input.reason,
            targetId: input.productId,
          });
        }
      });
    },
    /**
     * Updates mutable maker profile fields without changing its stable slug.
     *
     * @param input - Maker fields and authenticated administrator.
     * @returns The updated maker profile.
     * @rejects When authorization, lookup, conflicts, persistence, auditing, or operation logging fails.
     */
    async updateMaker(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Product does not exist.");
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      const attributes = actorAttributes(input.actor.clerkId, {
        makerId: input.makerId,
      });
      const [stored] = await db
        .select(makerProfileColumns)
        .from(schema.maker)
        .where(eq(schema.maker.id, input.makerId))
        .limit(1);
      if (!stored) throw new Error("Maker does not exist.");
      const links = input.links && parseMakerLinks(input.links);
      const phone =
        input.phone &&
        parseMakerPhone(
          input.phone,
          (input.address ?? storedMakerAddress(stored)).countryCode,
        );
      const located = await lookUpChangedAddress(
        input.address,
        storedMakerAddress(stored),
        input.locale ?? "en-US",
        attributes,
      );
      return await logger.operation(
        loggerMessages.database.catalog.updateMaker,
        async () =>
          await db.transaction(async (tx) => {
            const [before] = await tx
              .select(makerProfileColumns)
              .from(schema.maker)
              .where(eq(schema.maker.id, input.makerId))
              .for("update")
              .limit(1);
            if (!before) throw new Error("Maker does not exist.");
            if (
              located &&
              !sameMakerAddress(
                storedMakerAddress(before),
                storedMakerAddress(stored),
              )
            )
              throw new Error("web.admin.makers.locationConflict");

            const [after] = await tx
              .update(schema.maker)
              .set({
                ...(located
                  ? makerLocationColumns(located.address, located.pin)
                  : {}),
                description: input.description,
                name: input.name,
                // Omitted keeps the stored number; null or blank clears it.
                ...(input.phone === undefined ? {} : { phone: phone || null }),
                rootUrl: input.rootUrl,
                updatedAt: new Date(),
              })
              .where(eq(schema.maker.id, input.makerId))
              .returning(makerProfileColumns)
              .catch(mapCatalogNameConflict);
            if (!after) throw new Error("Maker does not exist.");
            const linksBefore = await queryMakerLinks(tx, [after.id]);
            if (links) await replaceMakerLinks(tx, after.id, links);
            if (dependencies && actorUser) {
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: { ...after, links: links ?? toMakerLinks(linksBefore) },
                before: { ...before, links: toMakerLinks(linksBefore) },
                definition: productAudit.makerUpdated,
                targetId: after.id,
              });
            }
            const [profile] = await queryMakerProfiles(tx, true, after.id);
            if (!profile) throw new Error("Maker does not exist.");
            return { ...profile, pin: located?.pin ?? null };
          }),
        attributes,
      );
    },
    /**
     * Sets product link validity.
     *
     * @param input - Product, validity decision, actor, and optional moderation reason.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async setProductLinkValidity(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Product does not exist.");
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      await logger.operation(
        loggerMessages.database.catalog.setProductLinkValidity,
        async () =>
          await db.transaction(async (tx) => {
            const [link] = await tx
              .select({
                isValid: schema.productLink.isValid,
                ownerClerkId: schema.product.ownerClerkId,
                ownerUserId: schema.user.id,
              })
              .from(schema.productLink)
              .innerJoin(
                schema.product,
                eq(schema.productLink.productId, schema.product.id),
              )
              .leftJoin(
                schema.user,
                eq(schema.product.ownerClerkId, schema.user.clerkId),
              )
              .where(
                and(
                  eq(schema.productLink.id, input.linkId),
                  eq(schema.product.id, input.productId),
                ),
              )
              .limit(1);
            if (!link) throw new Error("Product link does not exist.");
            if (
              link.ownerClerkId !== input.actor.clerkId &&
              !input.reason?.trim()
            ) {
              throw new Error("A moderation reason is required.");
            }
            await tx
              .update(schema.productLink)
              .set({
                isValid: input.isValid,
                updatedAt: new Date(),
              })
              .where(eq(schema.productLink.id, input.linkId));
            if (dependencies && actorUser) {
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: { isValid: input.isValid, linkId: input.linkId },
                before: { isValid: link.isValid, linkId: input.linkId },
                definition: productAudit.productLinkValidityChanged,
                ownerUserId: link.ownerUserId,
                reason: input.reason,
                targetId: input.productId,
              });
            }
          }),
        {
          attributes: {
            isValid: input.isValid,
            linkId: input.linkId,
            productId: input.productId,
          },
        },
      );
    },
    /**
     * Soft-deletes image.
     *
     * @param input - Actor, image, target type, and optional moderation reason.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async softDeleteImage(input) {
      if (input.targetType === "material") {
        if (!hasPermission(input.actor, "products.manage"))
          throw new Error("Image does not exist.");
        const dependencies = requireProductAudit(users, audit);
        const actorUser = dependencies
          ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
          : null;
        await db.transaction(async (tx) => {
          const context = await materialImageContext(tx, input.imageId);
          if (!(await softDeleteCatalogImage(tx, input))) return;
          if (dependencies && actorUser) {
            if (!context) throw new Error("Image does not exist.");
            await writeProductAdminAudit(dependencies.audit, tx, {
              actor: input.actor,
              actorUser,
              after: { deleted: true, imageId: input.imageId, ...context },
              before: { deleted: false, imageId: input.imageId, ...context },
              definition: productAudit.materialImageDeleted,
              targetId: context.materialId,
            });
          }
        });
        return;
      }
      if (input.targetType === "maker") {
        const dependencies = requireProductAudit(users, audit);
        const actorUser = dependencies
          ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
          : null;
        await db.transaction(async (tx) => {
          const context = await makerImageContext(tx, input.imageId);
          if (!(await softDeleteCatalogImage(tx, input))) return;
          if (dependencies && actorUser) {
            if (!context) throw new Error("Image does not exist.");
            await writeProductAdminAudit(dependencies.audit, tx, {
              actor: input.actor,
              actorUser,
              after: { deleted: true, imageId: input.imageId },
              before: { deleted: false, imageId: input.imageId },
              definition: productAudit.makerImageDeleted,
              reason: input.reason,
              targetId: context.makerId,
            });
          }
        });
        return;
      }
      if (input.targetType === "product") {
        const dependencies = requireProductAudit(users, audit);
        const actorUser = dependencies
          ? await dependencies.users.getByClerkId(input.actor.clerkId)
          : null;
        await db.transaction(async (tx) => {
          const context = dependencies
            ? await productImageContext(tx, input.imageId)
            : null;
          if (!(await softDeleteCatalogImage(tx, input))) return;
          if (dependencies && actorUser) {
            if (!context) throw new Error("Image does not exist.");
            await writeProductAudit(dependencies.audit, tx, {
              actor: input.actor,
              actorUser,
              after: { deleted: true, imageId: input.imageId },
              before: { deleted: false, imageId: input.imageId },
              definition: productAudit.imageDeleted,
              ownerClerkId: context.ownerClerkId,
              ownerUserId: context.ownerUserId,
              reason: input.reason,
              targetId: context.productId,
            });
          }
        });
        return;
      }
      const dependencies = requireCollectionAudit(
        users,
        audit,
        "collection_item",
      );
      if (!dependencies) throw new Error("Collection audit is not configured.");
      const actorUser = await dependencies.users.getByClerkId(
        input.actor.clerkId,
      );
      if (!actorUser) throw new Error("Image does not exist.");
      await db.transaction(async (tx) => {
        if (!(await softDeleteCatalogImage(tx, input))) return;
        const context = await collectionItemImageContext(tx, input.imageId);
        if (!context) throw new Error("Image does not exist.");
        await writeCollectionAudit(dependencies.audit, tx, {
          actor: input.actor,
          actorUser,
          after: { deleted: true, imageId: input.imageId },
          before: { deleted: false, imageId: input.imageId },
          definition: collectionAudit.imageDeleted,
          ownerUserId: context.ownerUserId,
          reason: input.reason,
          targetId: context.collectionItemId,
        });
      });
    },
    /**
     * Updates a reusable slider magnet preset.
     *
     * @param input - Authorized replacement preset fields.
     * @returns Updated preset.
     * @rejects When authorization, lookup, validation, persistence, auditing, or logging fails.
     */
    async updateSliderMagnetPreset(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Slider magnet preset does not exist.");
      const values = sliderMagnetPresetValues(input);
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      return await logger.operation(
        loggerMessages.database.catalog.updateSliderMagnetPreset,
        async () =>
          await db.transaction(async (tx) => {
            const [before] = await tx
              .select({
                configuration: schema.sliderMagnetPreset.configuration,
                id: schema.sliderMagnetPreset.id,
                magnetLayout: schema.sliderMagnetPreset.magnetLayout,
                name: schema.sliderMagnetPreset.name,
              })
              .from(schema.sliderMagnetPreset)
              .where(eq(schema.sliderMagnetPreset.id, input.presetId))
              .limit(1);
            if (!before)
              throw new Error("Slider magnet preset does not exist.");
            const [after] = await tx
              .update(schema.sliderMagnetPreset)
              .set({ ...values, updatedAt: new Date() })
              .where(eq(schema.sliderMagnetPreset.id, input.presetId))
              .returning({
                configuration: schema.sliderMagnetPreset.configuration,
                id: schema.sliderMagnetPreset.id,
                magnetLayout: schema.sliderMagnetPreset.magnetLayout,
                name: schema.sliderMagnetPreset.name,
              });
            if (!after) throw new Error("Slider magnet preset does not exist.");
            if (dependencies && actorUser)
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after,
                before,
                definition: productAudit.sliderMagnetPresetUpdated,
                targetId: after.id,
              });
            return after;
          }),
        actorAttributes(input.actor.clerkId, { presetId: input.presetId }),
      );
    },
    /**
     * Updates editable material content while preserving its stable slug.
     *
     * @param input - Material identifier, replacement content, and administrator.
     * @returns Updated material with images.
     * @rejects When authorization, validation, persistence, auditing, or logging fails.
     */
    async updateMaterial(input) {
      if (!hasPermission(input.actor, "products.manage"))
        throw new Error("Material does not exist.");
      const values = normalizeMaterialWrite(input);
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      return await logger.operation(
        loggerMessages.database.catalog.updateMaterial,
        async () =>
          await db.transaction(async (tx) => {
            const [before] = await tx
              .select({
                description: schema.material.description,
                id: schema.material.id,
                name: schema.material.name,
                slug: schema.material.slug,
              })
              .from(schema.material)
              .where(eq(schema.material.id, input.materialId))
              .limit(1);
            if (!before) throw new Error("Material does not exist.");
            const [duplicate] = await tx
              .select({ id: schema.material.id })
              .from(schema.material)
              .where(
                and(
                  eq(
                    sql`lower(${schema.material.name})`,
                    values.name.toLowerCase(),
                  ),
                  sql`${schema.material.id} <> ${input.materialId}`,
                ),
              )
              .limit(1);
            if (duplicate) throw new Error("Material name already exists.");
            const [after] = await tx
              .update(schema.material)
              .set({
                ...values,
                ...(input.updateSlug
                  ? {
                      slug: await nextMaterialSlug(
                        tx,
                        values.name,
                        input.materialId,
                      ),
                    }
                  : {}),
                updatedAt: new Date(),
              })
              .where(eq(schema.material.id, input.materialId))
              .returning({
                description: schema.material.description,
                id: schema.material.id,
                name: schema.material.name,
                slug: schema.material.slug,
              })
              .catch(mapCatalogNameConflict);
            if (!after) throw new Error("Material does not exist.");
            if (dependencies && actorUser) {
              await writeProductAdminAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after,
                before,
                definition: productAudit.materialUpdated,
                targetId: input.materialId,
              });
            }
            const images = await queryMaterialImages(tx, input.materialId);
            return {
              ...after,
              images,
              specifics: await queryMaterialSpecifics(tx, input.materialId),
            };
          }),
        actorAttributes(input.actor.clerkId, {
          materialId: input.materialId,
        }),
      );
    },
    /**
     * Updates product.
     *
     * @param input - Product identifier and replacement catalog fields.
     * @returns Updated product.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async updateProduct(input) {
      const dependencies = requireProductAudit(users, audit);
      const actorUser = dependencies
        ? await dependencies.users.ensure({ clerkId: input.actor.clerkId })
        : null;
      return await logger.operation(
        loggerMessages.database.catalog.updateProduct,
        async () => {
          assertProductMaterialsAndAppearance(input);
          assertPensProductFields(input);
          await validateFinishOptions(db, input.finishOptions);
          await db.transaction(async (tx) => {
            const [existing] = await tx
              .select({
                id: schema.product.id,
                ownerClerkId: schema.product.ownerClerkId,
                ownerUserId: schema.user.id,
                slug: schema.product.slug,
              })
              .from(schema.product)
              .innerJoin(
                schema.productType,
                eq(schema.product.productTypeId, schema.productType.id),
              )
              .leftJoin(
                schema.user,
                eq(schema.product.ownerClerkId, schema.user.clerkId),
              )
              .where(
                and(
                  eq(schema.product.id, input.productId),
                  eq(schema.productType.slug, input.productTypeSlug),
                ),
              )
              .limit(1);
            if (!existing) throw new Error("Product does not exist.");
            if (
              existing.ownerClerkId !== input.actor.clerkId &&
              !hasPermission(input.actor, "products.manage")
            ) {
              throw new Error("Product does not exist.");
            }
            const before =
              dependencies && actorUser
                ? productAuditState(
                    (
                      await queryProducts(
                        tx as unknown as Database,
                        input.productTypeSlug,
                        existing.slug,
                        input.actor,
                      )
                    )[0] ?? failProductLoad(),
                  )
                : undefined;
            await tx
              .update(schema.product)
              .set({
                ...(input.description !== undefined
                  ? {
                      description: normalizeOptionalDescription(
                        input.description,
                      ),
                    }
                  : {}),
                makerId: input.makerId,
                name: input.name,
                slug: input.slug,
                updatedAt: new Date(),
              })
              .where(eq(schema.product.id, input.productId));
            if (input.productLinks !== undefined)
              await replaceProductLinks(
                tx,
                input.productId,
                input.productLinks,
              );
            const assignments = await tx
              .select({
                id: schema.productMaterial.id,
                materialId: schema.productMaterialComponent.materialId,
                materialSpecificId:
                  schema.productMaterialComponent.materialSpecificId,
              })
              .from(schema.productMaterial)
              .innerJoin(
                schema.productMaterialComponent,
                eq(
                  schema.productMaterialComponent.productMaterialId,
                  schema.productMaterial.id,
                ),
              )
              .where(eq(schema.productMaterial.productId, input.productId));
            if (input.productTypeSlug === "nib") {
              const [owned] = await tx
                .select({ id: schema.collectionDetailNib.id })
                .from(schema.collectionDetailNib)
                .where(
                  eq(schema.collectionDetailNib.productNibId, input.productId),
                )
                .limit(1);
              const selected = input.materialAssignments[0]?.materials[0];
              if (
                owned &&
                (!selected ||
                  assignments.length !== 1 ||
                  assignments[0]?.materialId !== selected.materialId ||
                  assignments[0]?.materialSpecificId !==
                    selected.materialSpecificId)
              )
                throw new Error("web.nib.validation.baseMaterial");
            }
            const componentsByAssignment = new Map<
              number,
              MaterialSelection[]
            >();
            for (const row of assignments) {
              const components = componentsByAssignment.get(row.id) ?? [];
              components.push({
                materialId: row.materialId,
                materialSpecificId: row.materialSpecificId,
              });
              componentsByAssignment.set(row.id, components);
            }
            const requestedBySignature = new Map(
              input.materialAssignments.map((combination) => [
                materialCombinationSignature(combination),
                combination,
              ]),
            );
            const existingSignatures = new Set<string>();
            const removedIds: number[] = [];
            for (const [id, materials] of componentsByAssignment) {
              const signature = materialCombinationSignature({ materials });
              existingSignatures.add(signature);
              const requested = requestedBySignature.get(signature);
              if (!requested) removedIds.push(id);
              else
                await tx
                  .update(schema.productMaterial)
                  .set({
                    weight: requested.weight?.value ?? null,
                    weightUnit: requested.weight?.unit ?? null,
                  })
                  .where(eq(schema.productMaterial.id, id));
            }
            if (removedIds.length)
              await tx
                .delete(schema.productMaterial)
                .where(inArray(schema.productMaterial.id, removedIds));
            const additions = input.materialAssignments.filter(
              (combination) =>
                !existingSignatures.has(
                  materialCombinationSignature(combination),
                ),
            );
            if (additions.length)
              await insertProductMaterialCombinations(
                tx,
                input.productId,
                additions,
              );
            await replaceProductFinishOptions(
              tx,
              input.productId,
              input.finishOptions,
            );

            await assertProductRelationships(tx, input.productId, input);
            await updateProductSubtype(tx, input.productId, input);
            await replaceRefillCompatibility(tx, input.productId, input);
            await replaceCompatiblePenParts(tx, input.productId, input);
            await replacePenActuation(tx, input.productId, input);
            if (input.aliases !== undefined)
              await replaceProductAliases(
                tx,
                input.productId,
                input.aliases,
                input.actor.clerkId,
              );
            if (dependencies && actorUser) {
              const [updated] = await queryProducts(
                tx as unknown as Database,
                input.productTypeSlug,
                input.slug,
                input.actor,
              );
              if (!updated) throw new Error("Failed to load updated product.");
              await writeProductAudit(dependencies.audit, tx, {
                actor: input.actor,
                actorUser,
                after: productAuditState(updated),
                before,
                definition: productAudit.productUpdated,
                ownerClerkId: existing.ownerClerkId,
                ownerUserId: existing.ownerUserId,
                reason: input.reason,
                targetId: input.productId,
              });
            }
          });

          const updated = await this.getProduct(
            input.productTypeSlug,
            input.slug,
            input.actor,
          );
          if (!updated) throw new Error("Failed to load updated product.");
          return updated;
        },
        productAttributes(input),
      );
    },
  };
}

/**
 * Creates the collection database service.
 *
 * @param db - Application database.
 * @param users - User lookup service.
 * @param audit - Audit writer.
 * @param logger - Structured operation logger.
 * @returns Collection database operations.
 * @rejects When a returned collection operation fails authorization, persistence, or auditing.
 */
export function createCollectionsService(
  db: Database,
  users: UsersService,
  audit: AuditService,
  logger: Logger,
): CollectionsService {
  /**
   * Applies visibility with the existing ownership, moderation, and inheritance guards.
   * @param tx - Transaction owning the item mutation.
   * @param input - Authenticated visibility request.
   * @param actorUser - Actor resolved before entering the transaction.
   * @rejects When authorization, inheritance, persistence, or auditing fails.
   */
  async function applyItemVisibility(
    tx: CatalogTransaction,
    input: Parameters<CollectionsService["setItemVisibility"]>[0],
    actorUser: NonNullable<Awaited<ReturnType<UsersService["getByClerkId"]>>>,
  ): Promise<void> {
    const canManage = hasPermission(input.actor, "collections.manage");

    const [item] = await tx
      .select({
        collectionIsPrivate: schema.userCollection.isPrivate,
        installedButtonId: schema.collectionDetailSpinner.installedButtonId,
        installedInsertId: schema.collectionDetailSlider.installedInsertId,
        installedPlateId: schema.collectionDetailSlider.installedPlateId,
        fountainPenId: sql<
          number | null
        >`(select id from collection_detail_fountain_pen where id = ${schema.collectionItem.id})`,
        installedNibId: sql<
          number | null
        >`(select installed_nib_collection_item_id from collection_detail_fountain_pen where id = ${schema.collectionItem.id})`,
        installedParentId: sql<number | null>`coalesce(
              (select id from collection_detail_spinner where installed_button_id = ${schema.collectionItem.id}),
              (select id from collection_detail_slider where installed_plate_id = ${schema.collectionItem.id}),
              (select id from collection_detail_slider where installed_insert_id = ${schema.collectionItem.id}),
          (select id from collection_detail_fountain_pen where installed_nib_collection_item_id = ${schema.collectionItem.id}),
    (select pen_collection_item_id from collection_item_installed_pen_part where part_collection_item_id = ${schema.collectionItem.id})
            )`,
        isPrivate: schema.collectionItem.isPrivate,
        ownerId: schema.collectionItem.ownerId,
        privatedByClerkId: schema.collectionItem.privatedByClerkId,
      })
      .from(schema.collectionItem)
      .innerJoin(
        schema.userCollection,
        eq(schema.collectionItem.collectionId, schema.userCollection.id),
      )
      .leftJoin(
        schema.collectionDetailSpinner,
        eq(schema.collectionItem.id, schema.collectionDetailSpinner.id),
      )
      .leftJoin(
        schema.collectionDetailSlider,
        eq(schema.collectionItem.id, schema.collectionDetailSlider.id),
      )
      .where(eq(schema.collectionItem.id, input.collectionItemId))
      .for("update", { of: schema.collectionItem })
      .limit(1);
    if (!item || (item.ownerId !== actorUser.id && !canManage))
      throw new CollectionRuleError(
        "not_found",
        "Collection item does not exist.",
      );
    // An installed part inherits privacy, so only a change is an error.
    if (item.installedParentId != null && item.isPrivate !== input.isPrivate) {
      throw new CollectionItemPrivacyInheritedError(item.installedParentId);
    }
    const actorIsModerating = item.ownerId !== actorUser.id;
    if (
      !input.isPrivate &&
      item.privatedByClerkId &&
      item.privatedByClerkId !== input.actor.clerkId &&
      !actorIsModerating
    ) {
      throw new CollectionRuleError(
        "conflict",
        "Collection item is private by an administrator.",
      );
    }
    if (item.isPrivate === input.isPrivate) return;
    const installedComponentIds = [
      item.installedButtonId,
      item.installedPlateId,
      item.installedInsertId,
      item.installedNibId,
    ].filter((id): id is number => id !== null);
    if (item.isPrivate && !input.isPrivate && !item.collectionIsPrivate) {
      if (item.fountainPenId != null)
        await assertFountainPenNibsMayBePublic(tx, [item.fountainPenId]);
      await assertAssemblyComponentsMayBePublic(tx, {
        componentIds: installedComponentIds,
        operation: "publish",
      });
    }
    const before = {
      id: input.collectionItemId,
      isPrivate: item.isPrivate,
    };
    await tx
      .update(schema.collectionItem)
      .set(
        privacyUpdate({
          actorClerkId: input.actor.clerkId,
          actorIsModerating,
          isPrivate: input.isPrivate,
          reason: input.reason,
        }),
      )
      .where(eq(schema.collectionItem.id, input.collectionItemId));
    await writeCollectionAudit(audit, tx, {
      actor: input.actor,
      actorUser,
      after: { ...before, isPrivate: input.isPrivate },
      before,
      definition: collectionAudit.itemVisibilityChanged,
      ownerUserId: item.ownerId,
      reason: input.reason,
      targetId: input.collectionItemId,
    });
    if (item.isPrivate !== input.isPrivate && installedComponentIds.length) {
      const components = await tx
        .select({
          id: schema.collectionItem.id,
          ownerClerkId: schema.user.clerkId,
          privatedByClerkId: schema.collectionItem.privatedByClerkId,
          savedIsPrivate: schema.collectionItem.isPrivate,
        })
        .from(schema.collectionItem)
        .innerJoin(
          schema.user,
          eq(schema.collectionItem.ownerId, schema.user.id),
        )
        .where(inArray(schema.collectionItem.id, installedComponentIds));
      for (const component of components) {
        const staffForcedPrivate = Boolean(
          component.savedIsPrivate &&
            component.privatedByClerkId !== null &&
            component.privatedByClerkId !== component.ownerClerkId,
        );
        await writeCollectionAudit(audit, tx, {
          actor: input.actor,
          actorUser,
          after: {
            effectiveIsPrivate: staffForcedPrivate || input.isPrivate,
            inheritedFromItemId: input.collectionItemId,
            savedIsPrivate: component.savedIsPrivate,
          },
          before: {
            effectiveIsPrivate: staffForcedPrivate || item.isPrivate,
            inheritedFromItemId: input.collectionItemId,
            savedIsPrivate: component.savedIsPrivate,
          },
          definition: collectionAudit.itemVisibilityChanged,
          ownerUserId: item.ownerId,
          reason: input.reason,
          targetId: component.id,
        });
      }
    }
  }

  const service: CollectionsService = {
    /**
     * Applies one serialized collection-item approval transition with transactional auditing.
     *
     * @param input - Authorized approval decision.
     * @returns The resulting approval state, and the owner it notified.
     * @rejects When authorization, validation, lookup, persistence, or auditing fails.
     */
    async decideItemApproval(input) {
      if (!hasPermission(input.actor, "collections.manage")) {
        throw new CollectionRuleError(
          "not_found",
          "Collection item does not exist.",
        );
      }
      const reason = input.reason.trim();
      if (!reason || reason.length > 1000) {
        throw new Error("A decision reason is required.");
      }
      return await loggedMutation(
        logger,
        loggerMessages.database.collections.updateItem,
        async () =>
          await db.transaction(async (tx) => {
            const [item] = await tx
              .select({
                approvalStatus: schema.collectionItem.approvalStatus,
                approvalDecidedAt: schema.collectionItem.approvalDecidedAt,
                name: sql<
                  string | null
                >`coalesce(${schema.collectionItem.displayName}, (select name from product where id = collection_catalog_product(${schema.collectionItem.id})))`,
                ownerId: schema.collectionItem.ownerId,
                ownerClerkId: schema.user.clerkId,
              })
              .from(schema.collectionItem)
              .innerJoin(
                schema.user,
                eq(schema.user.id, schema.collectionItem.ownerId),
              )
              .where(eq(schema.collectionItem.id, input.collectionItemId))
              .limit(1)
              .for("update", { of: schema.collectionItem });
            if (!item)
              throw new CollectionRuleError(
                "not_found",
                "Collection item does not exist.",
              );
            const approvalStatus = nextApprovalStatus(
              item.approvalStatus,
              input.action,
            );
            const [actorUser] = await tx
              .select({ id: schema.user.id, username: schema.user.username })
              .from(schema.user)
              .where(eq(schema.user.clerkId, input.actor.clerkId))
              .limit(1);
            if (!actorUser)
              throw new CollectionRuleError(
                "not_found",
                "Collection item does not exist.",
              );
            const occurredAt = new Date();
            await tx
              .update(schema.collectionItem)
              .set({
                approvalDecidedAt: occurredAt,
                approvalDecisionReason: reason,
                approvalStatus,
                updatedAt: occurredAt,
              })
              .where(eq(schema.collectionItem.id, input.collectionItemId));
            await writeCollectionAudit(audit, tx, {
              actor: input.actor,
              actorUser,
              after: {
                approvalStatus,
                approvalDecidedAt: occurredAt.toISOString(),
              },
              before: {
                approvalStatus: item.approvalStatus,
                approvalDecidedAt:
                  item.approvalDecidedAt?.toISOString() ?? null,
              },
              definition:
                input.action === "approve"
                  ? collectionAudit.itemApproved
                  : input.action === "reject"
                    ? collectionAudit.itemRejected
                    : collectionAudit.itemApprovalReversed,
              occurredAt,
              ownerUserId: item.ownerId,
              permissionRequired: true,
              reason,
              targetId: input.collectionItemId,
            });
            const notifiedClerkId = await notifyApprovalDecision(tx, {
              actorClerkId: input.actor.clerkId,
              name: item.name || `#${input.collectionItemId}`,
              ownerClerkId: item.ownerClerkId,
              reason,
              sendId: `approval:item:${input.collectionItemId}:${approvalStatus}:${occurredAt.toISOString()}`,
              status: approvalStatus,
              target: "collectionItem",
            });
            return { approvalStatus, notifiedClerkId };
          }),
        actorAttributes(input.actor.clerkId, {
          collectionItemId: input.collectionItemId,
        }),
      );
    },
    /**
     * Creates collection.
     *
     * @param input - Collection values and authenticated actor.
     * @returns Created collection.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async createCollection(input) {
      return await logger.operation(
        loggerMessages.database.collections.create,
        async () => {
          const owner = await users.ensure({ clerkId: input.actor.clerkId });
          const collectionId = await db.transaction(async (tx) => {
            const id = await insertCollection(tx, owner.id, input);
            await writeCollectionAudit(audit, tx, {
              actor: input.actor,
              actorUser: owner,
              after: {
                id,
                isPrivate: input.isPrivate,
                ...validatedCollectionValues(input),
              },
              definition: collectionAudit.collectionCreated,
              ownerUserId: owner.id,
              targetId: id,
            });
            return id;
          });
          const collection = (
            await queryCollections(db, {
              collectionId,
              includePrivate: true,
              ownerUserId: owner.id,
              viewerClerkId: input.actor.clerkId,
              viewerCanManage: false,
            })
          )[0];
          if (!collection) throw new Error("Failed to load collection.");
          return collection;
        },
        actorAttributes(input.actor.clerkId),
      );
    },
    /**
     * Adds one Pen or Pen-part product with its installed-part snapshot.
     *
     * @param input - Product, collection, serial, installed parts, and actor.
     * @returns Identifier of the created collection item.
     * @rejects When validation, authorization, persistence, auditing, or logging fails.
     */
    async addPenProduct(input) {
      return await logger.operation(
        loggerMessages.database.collections.addPenProduct,
        async () => {
          const owner = await users.ensure({ clerkId: input.actor.clerkId });
          return await db.transaction(async (tx) => {
            const resolvedCollection = await resolveCollectionForWrite(tx, {
              collectionId: input.collectionId ?? null,
              newCollection: input.newCollection ?? null,
              ownerId: owner.id,
            });
            if (resolvedCollection.created) {
              await writeCollectionAudit(audit, tx, {
                actor: input.actor,
                actorUser: owner,
                after: {
                  id: resolvedCollection.id,
                  isPrivate: resolvedCollection.created.isPrivate,
                  ...validatedCollectionValues(resolvedCollection.created),
                },
                definition: collectionAudit.collectionCreated,
                ownerUserId: owner.id,
                targetId: resolvedCollection.id,
              });
            }
            // Check visibility first, so a hidden product looks the same as a missing one.
            await assertVisibleProducts(tx, input.actor, [
              input.productId,
              input.installedRefillProductId,
            ]);
            const [product] = await tx
              .select({ slug: schema.productType.slug })
              .from(schema.product)
              .innerJoin(
                schema.productType,
                eq(schema.product.productTypeId, schema.productType.id),
              )
              .where(eq(schema.product.id, input.productId))
              .limit(1);
            if (product?.slug !== input.productTypeSlug) {
              throw new CollectionRuleError(
                "invalid",
                "Collection product type does not match.",
              );
            }
            if (
              input.materialAssignmentIds !== undefined &&
              input.productTypeSlug !== "fountain-pen"
            )
              throw new CollectionRuleError(
                "invalid",
                "Only fountain pens support multiple material selections.",
              );
            if (
              input.fountainPen !== undefined &&
              input.productTypeSlug !== "fountain-pen"
            )
              throw new CollectionRuleError(
                "invalid",
                "Only fountain pens may declare nib setup.",
              );
            if (input.nib !== undefined && input.productTypeSlug !== "nib")
              throw new CollectionRuleError(
                "invalid",
                "Only nibs may declare nib specifications.",
              );
            const materialSelection =
              input.materialAssignmentIds !== undefined
                ? await resolveIndependentProductMaterials(
                    tx,
                    input.productId,
                    input.materialAssignmentIds,
                  )
                : input.materialAssignmentId
                  ? await resolveProductMaterial(
                      tx,
                      input.productId,
                      input.materialAssignmentId,
                    )
                  : [];
            const [item] = await tx
              .insert(schema.collectionItem)
              .values({
                collectionId: resolvedCollection.id,
                description: normalizeOptionalDescription(input.description),
                displayName: input.displayName.trim(),
                ownerId: owner.id,
                serialNumber: normalizeOptionalText(input.serialNumber),
              })
              .returning({ id: schema.collectionItem.id });
            if (!item) throw new Error("Failed to create collection item.");
            await replaceCollectionItemMaterials(
              tx,
              item.id,
              materialSelection,
            );
            await createInitialOwnershipPeriod(tx, item.id, input.ownership);
            await applyCollectionItemMetadata(tx, item.id, input.metadata);
            if (input.productTypeSlug === "fountain-pen") {
              await writeFountainPenItem(
                tx,
                item.id,
                input.productId,
                input.fountainPen,
                owner.id,
                resolvedCollection.id,
                true,
              );
              if (input.fountainPen?.nib?.mode === "owned") {
                const nibId = input.fountainPen.nib.ownedNibCollectionItemId;
                const [saved] = await tx
                  .select({ isPrivate: schema.collectionItem.isPrivate })
                  .from(schema.collectionItem)
                  .where(eq(schema.collectionItem.id, nibId));
                if (!saved)
                  throw new CollectionRuleError(
                    "invalid",
                    "web.fountainPen.unavailableNib",
                  );
                await writeCollectionAudit(audit, tx, {
                  actor: input.actor,
                  actorUser: owner,
                  before: {
                    effectiveIsPrivate: saved.isPrivate,
                    inheritedFromItemId: null,
                    savedIsPrivate: saved.isPrivate,
                  },
                  after: {
                    effectiveIsPrivate: false,
                    inheritedFromItemId: item.id,
                    savedIsPrivate: saved.isPrivate,
                  },
                  definition: collectionAudit.itemUpdated,
                  ownerUserId: owner.id,
                  targetId: nibId,
                });
              }
            } else if (input.productTypeSlug === "nib") {
              await writeNibItem(tx, item.id, input.productId, input.nib, true);
            } else if (input.productTypeSlug === "pen") {
              await tx
                .insert(schema.collectionDetailPen)
                .values({
                  id: item.id,
                  installedRefillOfferingId: input.installedRefillOfferingId,
                  installedRefillProductId: input.installedRefillProductId,
                  productPenId: input.productId,
                })
                .catch(mapCollectionConstraint);
            } else if (input.productTypeSlug === "pen-clip") {
              await tx.insert(schema.collectionDetailPenClip).values({
                id: item.id,
                productPenClipId: input.productId,
              });
            } else if (input.productTypeSlug === "pen-tip") {
              await tx.insert(schema.collectionDetailPenTip).values({
                id: item.id,
                productPenTipId: input.productId,
              });
            } else if (input.productTypeSlug === "pen-top-cap") {
              await tx.insert(schema.collectionDetailPenTopCap).values({
                id: item.id,
                productPenTopCapId: input.productId,
              });
            } else if (input.productTypeSlug === "pen-mechanism") {
              await tx.insert(schema.collectionDetailPenMechanism).values({
                id: item.id,
                productPenMechanismId: input.productId,
              });
            } else {
              await tx.insert(schema.collectionDetailPenActuator).values({
                id: item.id,
                productPenActuatorId: input.productId,
              });
            }
            if (
              input.productTypeSlug !== "fountain-pen" &&
              input.productTypeSlug !== "nib"
            )
              await replaceInstalledPenParts(tx, {
                collectionId: resolvedCollection.id,
                collectionItemId: item.id,
                ownerId: owner.id,
                productId: input.productId,
                partCollectionItemIds: input.installedPenPartCollectionItemIds,
                customizationConfirmedPartCollectionItemIds:
                  input.customizationConfirmedPartCollectionItemIds,
                installedPenActuations: input.installedPenActuations,
              });
            await createCollectionFinishOption(tx, {
              collectionItemId: item.id,
              customFinish: input.customFinish,
              productFinishOptionId: input.finishOptionId,
              productId: input.productId,
            });
            if (input.isPrivate !== undefined) {
              await applyItemVisibility(
                tx,
                {
                  actor: input.actor,
                  collectionItemId: item.id,
                  isPrivate: input.isPrivate,
                },
                owner,
              );
            }
            await touchCollection(tx, resolvedCollection.id);
            await writeCollectionAudit(audit, tx, {
              actor: input.actor,
              actorUser: owner,
              after: {
                ...(input.productTypeSlug === "fountain-pen" ||
                input.productTypeSlug === "nib"
                  ? await fountainPenItemAuditState(tx, item.id)
                  : {}),
                collectionId: resolvedCollection.id,
                installedPenActuations: await installedPenActuationAuditState(
                  tx,
                  item.id,
                ),
                installedPenPartCollectionItemIds:
                  input.installedPenPartCollectionItemIds,
                customizationConfirmedPartCollectionItemIds:
                  input.customizationConfirmedPartCollectionItemIds ?? [],
                description: normalizeOptionalDescription(input.description),
                displayName: input.displayName.trim(),
                id: item.id,
                installedRefillOfferingId: input.installedRefillOfferingId,
                installedRefillProductId: input.installedRefillProductId,
                materialAssignmentId: input.materialAssignmentId,
                productId: input.productId,
                productTypeSlug: input.productTypeSlug,
                serialNumber: normalizeOptionalText(input.serialNumber),
              },
              definition: collectionAudit.itemCreated,
              ownerUserId: owner.id,
              targetId: item.id,
            });
            return item.id;
          });
        },
        actorAttributes(input.actor.clerkId, { productId: input.productId }),
      );
    },
    /**
     * Adds a spinner and optional button to a collection.
     *
     * @param input - Collection, spinner, optional button, overrides, and actor.
     * @returns Identifiers of the created spinner and optional button items.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async addSpinner(input) {
      return await logger.operation(
        loggerMessages.database.collections.addSpinner,
        async () => {
          const owner = await users.ensure({ clerkId: input.actor.clerkId });
          return await db.transaction(async (tx) => {
            await assertVisibleProducts(tx, input.actor, [
              input.spinnerProductId,
              input.buttonProductId,
            ]);
            const resolvedCollection = await resolveCollectionForWrite(tx, {
              collectionId: input.collectionId ?? null,
              newCollection: input.newCollection ?? null,
              ownerId: owner.id,
            });
            const collectionId = resolvedCollection.id;
            if (resolvedCollection.created) {
              await writeCollectionAudit(audit, tx, {
                actor: input.actor,
                actorUser: owner,
                after: {
                  id: collectionId,
                  isPrivate: resolvedCollection.created.isPrivate,
                  ...validatedCollectionValues(resolvedCollection.created),
                },
                definition: collectionAudit.collectionCreated,
                ownerUserId: owner.id,
                targetId: collectionId,
              });
            }
            let buttonItemId: number | null = null;
            if (
              input.buttonProductId === null &&
              (input.buttonMaterialAssignmentId !== null ||
                input.buttonFinishOptionId !== null ||
                input.buttonCustomFinish !== null)
            ) {
              throw new CollectionRuleError(
                "invalid",
                "Button product is required.",
              );
            }
            if (input.buttonProductId !== null) {
              if (
                input.buttonMaterialAssignmentId === null ||
                (input.buttonFinishOptionId !== null &&
                  input.buttonCustomFinish !== null)
              ) {
                throw new CollectionRuleError(
                  "invalid",
                  "Button material is required.",
                );
              }
              const buttonMaterial = await resolveProductMaterial(
                tx,
                input.buttonProductId,
                input.buttonMaterialAssignmentId,
              );
              const [buttonItem] = await tx
                .insert(schema.collectionItem)
                .values({
                  collectionId,
                  ownerId: owner.id,
                })
                .returning({ id: schema.collectionItem.id });
              if (!buttonItem) throw new Error("Failed to create button item.");
              await replaceCollectionItemMaterials(
                tx,
                buttonItem.id,
                buttonMaterial,
              );
              await createInitialOwnershipPeriod(
                tx,
                buttonItem.id,
                input.ownership,
              );
              await tx.insert(schema.collectionDetailSpinnerButton).values({
                id: buttonItem.id,
                productSpinnerButtonId: input.buttonProductId,
              });
              await createCollectionFinishOption(tx, {
                collectionItemId: buttonItem.id,
                customFinish: input.buttonCustomFinish,
                productFinishOptionId: input.buttonFinishOptionId,
                productId: input.buttonProductId,
              });
              buttonItemId = buttonItem.id;
              await writeCollectionAudit(audit, tx, {
                actor: input.actor,
                actorUser: owner,
                after: {
                  collectionId,
                  id: buttonItem.id,
                  materialAssignmentId: input.buttonMaterialAssignmentId,
                  materials: buttonMaterial,
                },
                definition: collectionAudit.itemCreated,
                ownerUserId: owner.id,
                targetId: buttonItem.id,
              });
            }

            const spinnerMaterial = await resolveProductMaterial(
              tx,
              input.spinnerProductId,
              input.spinnerMaterialAssignmentId,
            );
            const [spinnerItem] = await tx
              .insert(schema.collectionItem)
              .values({
                collectionId,
                ...(input.description !== undefined
                  ? {
                      description: normalizeOptionalDescription(
                        input.description,
                      ),
                    }
                  : {}),
                displayName: input.displayName,
                ownerId: owner.id,
                ...(input.serialNumber !== undefined
                  ? { serialNumber: normalizeOptionalText(input.serialNumber) }
                  : {}),
              })
              .returning({ id: schema.collectionItem.id });
            if (!spinnerItem) throw new Error("Failed to create spinner item.");
            await replaceCollectionItemMaterials(
              tx,
              spinnerItem.id,
              spinnerMaterial,
            );
            await createInitialOwnershipPeriod(
              tx,
              spinnerItem.id,
              input.ownership,
            );
            await applyCollectionItemMetadata(
              tx,
              spinnerItem.id,
              input.metadata,
            );
            await tx.insert(schema.collectionDetailSpinner).values({
              ...(input.bearing !== undefined
                ? { bearing: normalizeOptionalText(input.bearing) }
                : {}),
              id: spinnerItem.id,
              installedButtonId: buttonItemId,
              productSpinnerId: input.spinnerProductId,
            });
            await createCollectionFinishOption(tx, {
              collectionItemId: spinnerItem.id,
              customFinish: input.spinnerCustomFinish,
              productFinishOptionId: input.spinnerFinishOptionId,
              productId: input.spinnerProductId,
            });
            if (input.isPrivate !== undefined) {
              await applyItemVisibility(
                tx,
                {
                  actor: input.actor,
                  collectionItemId: spinnerItem.id,
                  isPrivate: input.isPrivate,
                },
                owner,
              );
            }
            await touchCollection(tx, collectionId);
            await writeCollectionAudit(audit, tx, {
              actor: input.actor,
              actorUser: owner,
              after: {
                collectionId,
                description: normalizeOptionalDescription(input.description),
                displayName: input.displayName,
                id: spinnerItem.id,
                installedButtonId: buttonItemId,
                materialAssignmentId: input.spinnerMaterialAssignmentId,
                materials: spinnerMaterial,
              },
              definition: collectionAudit.itemCreated,
              ownerUserId: owner.id,
              targetId: spinnerItem.id,
            });
            return { buttonItemId, spinnerItemId: spinnerItem.id };
          });
        },
        actorAttributes(input.actor.clerkId, {
          buttonProductId: input.buttonProductId,
          spinnerProductId: input.spinnerProductId,
        }),
      );
    },
    /**
     * Adds a spinner button to a collection.
     *
     * @param input - Collection item, button product, overrides, and actor.
     * @returns Identifier of the created button item.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async addSpinnerButton(input) {
      return await logger.operation(
        loggerMessages.database.collections.addSpinnerButton,
        async () => {
          const owner = await users.ensure({ clerkId: input.actor.clerkId });
          return await db.transaction(async (tx) => {
            await assertVisibleProducts(tx, input.actor, [input.productId]);
            const resolvedCollection = await resolveCollectionForWrite(tx, {
              collectionId: input.collectionId ?? null,
              newCollection: input.newCollection ?? null,
              ownerId: owner.id,
            });
            const collectionId = resolvedCollection.id;
            if (resolvedCollection.created) {
              await writeCollectionAudit(audit, tx, {
                actor: input.actor,
                actorUser: owner,
                after: {
                  id: collectionId,
                  isPrivate: resolvedCollection.created.isPrivate,
                  ...validatedCollectionValues(resolvedCollection.created),
                },
                definition: collectionAudit.collectionCreated,
                ownerUserId: owner.id,
                targetId: collectionId,
              });
            }
            const materialSelection = await resolveProductMaterial(
              tx,
              input.productId,
              input.materialAssignmentId,
            );
            const [item] = await tx
              .insert(schema.collectionItem)
              .values({
                collectionId,
                ...(input.description !== undefined
                  ? {
                      description: normalizeOptionalDescription(
                        input.description,
                      ),
                    }
                  : {}),
                displayName: input.displayName,
                ownerId: owner.id,
                ...(input.serialNumber !== undefined
                  ? { serialNumber: normalizeOptionalText(input.serialNumber) }
                  : {}),
              })
              .returning({ id: schema.collectionItem.id });
            if (!item) throw new Error("Failed to create collection item.");
            await replaceCollectionItemMaterials(
              tx,
              item.id,
              materialSelection,
            );
            await createInitialOwnershipPeriod(tx, item.id, input.ownership);
            await applyCollectionItemMetadata(tx, item.id, input.metadata);
            await tx.insert(schema.collectionDetailSpinnerButton).values({
              id: item.id,
              productSpinnerButtonId: input.productId,
            });
            await createCollectionFinishOption(tx, {
              collectionItemId: item.id,
              customFinish: input.customFinish,
              productFinishOptionId: input.finishOptionId,
              productId: input.productId,
            });
            if (input.isPrivate !== undefined) {
              await applyItemVisibility(
                tx,
                {
                  actor: input.actor,
                  collectionItemId: item.id,
                  isPrivate: input.isPrivate,
                },
                owner,
              );
            }
            await touchCollection(tx, collectionId);
            await writeCollectionAudit(audit, tx, {
              actor: input.actor,
              actorUser: owner,
              after: {
                collectionId,
                description: normalizeOptionalDescription(input.description),
                displayName: input.displayName,
                id: item.id,
                materialAssignmentId: input.materialAssignmentId,
                materials: materialSelection,
              },
              definition: collectionAudit.itemCreated,
              ownerUserId: owner.id,
              targetId: item.id,
            });
            return item.id;
          });
        },
        actorAttributes(input.actor.clerkId, { productId: input.productId }),
      );
    },
    /**
     * Adds one standalone slider product without creating related component items.
     *
     * @param input - Exact product, collection, appearance snapshot, and actor.
     * @returns Identifier of the created collection item.
     * @rejects When validation, authorization, persistence, auditing, or logging fails.
     */
    async addSliderProduct(input) {
      return await logger.operation(
        loggerMessages.database.collections.addSliderProduct,
        async () => {
          const owner = await users.ensure({ clerkId: input.actor.clerkId });
          return await db.transaction(async (tx) => {
            await assertVisibleProducts(tx, input.actor, [input.productId]);
            const resolvedCollection = await resolveCollectionForWrite(tx, {
              collectionId: input.collectionId ?? null,
              newCollection: input.newCollection ?? null,
              ownerId: owner.id,
            });
            if (resolvedCollection.created) {
              await writeCollectionAudit(audit, tx, {
                actor: input.actor,
                actorUser: owner,
                after: {
                  id: resolvedCollection.id,
                  isPrivate: resolvedCollection.created.isPrivate,
                  ...validatedCollectionValues(resolvedCollection.created),
                },
                definition: collectionAudit.collectionCreated,
                ownerUserId: owner.id,
                targetId: resolvedCollection.id,
              });
            }
            const materialSelection = await resolveProductMaterial(
              tx,
              input.productId,
              input.materialAssignmentId,
            );
            const [product] = await tx
              .select({
                bodyMagnetLayout: schema.productDetailSlider.magnetLayout,
                includedInsertMagnetLayout:
                  schema.productDetailSliderInsert.magnetLayout,
                magnetConfiguration:
                  schema.productDetailSlider.magnetConfiguration,
                slug: schema.productType.slug,
              })
              .from(schema.product)
              .innerJoin(
                schema.productType,
                eq(schema.product.productTypeId, schema.productType.id),
              )
              .leftJoin(
                schema.productDetailSlider,
                eq(schema.product.id, schema.productDetailSlider.id),
              )
              .leftJoin(
                schema.productDetailSliderInsert,
                eq(
                  schema.productDetailSlider.includedInsertProductId,
                  schema.productDetailSliderInsert.id,
                ),
              )
              .where(eq(schema.product.id, input.productId))
              .limit(1);
            if (product?.slug !== input.productTypeSlug) {
              throw new CollectionRuleError(
                "invalid",
                "Collection product type does not match.",
              );
            }
            const [item] = await tx
              .insert(schema.collectionItem)
              .values({
                collectionId: resolvedCollection.id,
                ...(input.description !== undefined
                  ? {
                      description: normalizeOptionalDescription(
                        input.description,
                      ),
                    }
                  : {}),
                displayName: input.displayName,
                ownerId: owner.id,
                ...(input.serialNumber !== undefined
                  ? { serialNumber: normalizeOptionalText(input.serialNumber) }
                  : {}),
              })
              .returning({ id: schema.collectionItem.id });
            if (!item) throw new Error("Failed to create collection item.");
            await replaceCollectionItemMaterials(
              tx,
              item.id,
              materialSelection,
            );
            await createInitialOwnershipPeriod(tx, item.id, input.ownership);
            await applyCollectionItemMetadata(tx, item.id, input.metadata);
            if (input.productTypeSlug === "slider") {
              const magnetLayout =
                product.includedInsertMagnetLayout ?? product.bodyMagnetLayout;
              await tx.insert(schema.collectionDetailSlider).values({
                id: item.id,
                magnetConfiguration:
                  magnetLayout &&
                  sliderMagnetConfigurationIsValid(
                    product.magnetConfiguration,
                    magnetLayout,
                  )
                    ? product.magnetConfiguration
                    : null,
                productSliderId: input.productId,
              });
            } else if (input.productTypeSlug === "slider-plate") {
              await tx.insert(schema.collectionDetailSliderPlate).values({
                id: item.id,
                productSliderPlateId: input.productId,
              });
            } else {
              await tx.insert(schema.collectionDetailSliderInsert).values({
                id: item.id,
                productSliderInsertId: input.productId,
              });
            }
            await createCollectionFinishOption(tx, {
              collectionItemId: item.id,
              customFinish: input.customFinish,
              productFinishOptionId: input.finishOptionId,
              productId: input.productId,
            });
            if (input.isPrivate !== undefined) {
              await applyItemVisibility(
                tx,
                {
                  actor: input.actor,
                  collectionItemId: item.id,
                  isPrivate: input.isPrivate,
                },
                owner,
              );
            }
            await touchCollection(tx, resolvedCollection.id);
            await writeCollectionAudit(audit, tx, {
              actor: input.actor,
              actorUser: owner,
              after: {
                collectionId: resolvedCollection.id,
                description: normalizeOptionalDescription(input.description),
                displayName: input.displayName,
                id: item.id,
                materialAssignmentId: input.materialAssignmentId,
                materials: materialSelection,
                productId: input.productId,
                productTypeSlug: input.productTypeSlug,
              },
              definition: collectionAudit.itemCreated,
              ownerUserId: owner.id,
              targetId: item.id,
            });
            return item.id;
          });
        },
        actorAttributes(input.actor.clerkId, { productId: input.productId }),
      );
    },
    /**
     * Adds any supported product to a collection, asking for confirmation when the user already owns it.
     *
     * @param input - Parsed create-item input and the acting user.
     * @returns The new item, or the owned counts when confirmation is needed.
     * @rejects When validation, authorization, persistence, auditing, or logging fails.
     */
    async addProduct({ actor, confirmed, ...input }) {
      const duplicateCounts = await service.countOwnedProducts({
        actorClerkId: actor.clerkId,
        productIds: [
          input.productId,
          ...(input.buttonProductId ? [input.buttonProductId] : []),
        ],
      });
      if (!confirmed && Object.keys(duplicateCounts).length) {
        return { duplicateCounts, status: "duplicate" };
      }

      const shared = {
        actor,
        collectionId: input.collectionId,
        description: input.description,
        displayName: input.displayName,
        ...(input.isPrivate !== undefined
          ? { isPrivate: input.isPrivate }
          : {}),
        metadata: input.metadata,
        newCollection: input.newCollection,
        ownership: input.ownership,
        serialNumber: input.serialNumber,
      };
      const customFinish =
        input.customFinish && toFinishWriteOption(input.customFinish);
      const slug = input.productTypeSlug;
      let collectionItemId: number;
      if (isPenCollectionProductType(slug)) {
        collectionItemId = await service.addPenProduct({
          ...shared,
          customFinish,
          customizationConfirmedPartCollectionItemIds:
            input.customizationConfirmedPartCollectionItemIds,
          finishOptionId: input.finishOptionId,
          fountainPen: input.fountainPen,
          installedPenActuations: input.installedPenActuations,
          installedPenPartCollectionItemIds:
            input.installedPenPartCollectionItemIds,
          installedRefillOfferingId: input.installedRefillOfferingId,
          installedRefillProductId: input.installedRefillProductId,
          materialAssignmentId: input.materialAssignmentId,
          materialAssignmentIds: input.materialAssignmentIds,
          nib: input.nib,
          productId: input.productId,
          productTypeSlug: slug,
        });
      } else {
        const materialAssignmentId = input.materialAssignmentId;
        if (materialAssignmentId === null) {
          throw new CollectionRuleError(
            "invalid",
            "Collection product material is required.",
          );
        }
        if (slug === "spinner") {
          collectionItemId = (
            await service.addSpinner({
              ...shared,
              bearing: input.bearing,
              buttonCustomFinish:
                input.buttonCustomFinish &&
                toFinishWriteOption(input.buttonCustomFinish),
              buttonFinishOptionId: input.buttonFinishOptionId,
              buttonMaterialAssignmentId: input.buttonMaterialAssignmentId,
              buttonProductId: input.buttonProductId,
              spinnerCustomFinish: customFinish,
              spinnerFinishOptionId: input.finishOptionId,
              spinnerMaterialAssignmentId: materialAssignmentId,
              spinnerProductId: input.productId,
            })
          ).spinnerItemId;
        } else if (slug === "spinner-button") {
          collectionItemId = await service.addSpinnerButton({
            ...shared,
            customFinish,
            finishOptionId: input.finishOptionId,
            materialAssignmentId,
            productId: input.productId,
          });
        } else {
          collectionItemId = await service.addSliderProduct({
            ...shared,
            customFinish,
            finishOptionId: input.finishOptionId,
            materialAssignmentId,
            productId: input.productId,
            productTypeSlug: slug,
          });
        }
      }
      const item = await service.getOwnedItem(actor, collectionItemId);
      if (!item) throw new Error("Failed to load collection item.");
      return {
        collectionId: item.collectionId,
        collectionItemId,
        status: "added",
      };
    },
    /**
     * Counts owned products.
     *
     * @param input - Actor and product identifiers to count.
     * @returns Owned-item counts keyed by requested product identifier.
     * @rejects When the user lookup or database query fails.
     */
    async countOwnedProducts(input) {
      const { actorClerkId, productIds } = input;
      if (!productIds.length) return {};
      const owner = await users.getByClerkId(actorClerkId);
      if (!owner) return {};
      const mappedProductId = sql<
        number | null
      >`collection_catalog_product(${schema.collectionItem.id})`.mapWith(
        schema.product.id,
      );
      const rows = await db
        .select({
          count: count(schema.collectionItem.id),
          productId: mappedProductId,
        })
        .from(schema.collectionItem)
        .where(
          and(
            eq(schema.collectionItem.ownerId, owner.id),
            eq(schema.collectionItem.owned, true),
          ),
        )
        .groupBy(mappedProductId);
      const result: Record<number, number> = {};
      for (const row of rows) {
        if (row.productId !== null && productIds.includes(row.productId)) {
          result[row.productId] = Number(row.count);
        }
      }
      return result;
    },
    /**
     * Moves or permanently deletes a collection and its contents.
     *
     * @param input - Authorized deletion request.
     * @returns Completion after the transaction commits.
     * @rejects When a collection is inaccessible or persistence, audit writing, or operation logging fails.
     */
    async deleteCollection(input) {
      if (input.confirmed !== true)
        throw new CollectionRuleError(
          "invalid",
          "Collection deletion confirmation is required.",
        );
      await logger.operation(
        loggerMessages.database.collections.delete,
        async () => {
          await db.transaction(async (tx) => {
            // Resolve identity under the same lock used by account erasure and audit triggers.
            await tx.execute(
              sql`select pg_advisory_xact_lock(hashtextextended(${`account-erasure:${input.actor.clerkId}`}, 0))`,
            );
            const [actorUser] = await tx
              .select({ id: schema.user.id, username: schema.user.username })
              .from(schema.user)
              .where(eq(schema.user.clerkId, input.actor.clerkId));
            if (!actorUser)
              throw new CollectionRuleError(
                "not_found",
                "Collection does not exist.",
              );
            const collectionIds = [
              input.collectionId,
              ...(input.destinationCollectionId === null
                ? []
                : [input.destinationCollectionId]),
            ];
            for (const id of [...new Set(collectionIds)].sort(
              (a, b) => a - b,
            )) {
              await lockTarget(tx, { type: "collection", id });
            }
            const collections = await tx
              .select({
                id: schema.userCollection.id,
                name: schema.userCollection.name,
                ownerId: schema.userCollection.ownerId,
              })
              .from(schema.userCollection)
              .where(inArray(schema.userCollection.id, collectionIds))
              .orderBy(asc(schema.userCollection.id))
              .for("update");
            const source = collections.find(
              ({ id }) => id === input.collectionId,
            );
            if (
              !source ||
              (source.ownerId !== actorUser.id &&
                !hasPermission(input.actor, "collections.manage"))
            ) {
              throw new CollectionRuleError(
                "not_found",
                "Collection does not exist.",
              );
            }
            const destination =
              input.destinationCollectionId === null
                ? null
                : collections.find(
                    ({ id }) => id === input.destinationCollectionId,
                  );
            if (
              input.destinationCollectionId === input.collectionId ||
              (input.destinationCollectionId !== null &&
                (!destination || destination.ownerId !== source.ownerId))
            ) {
              throw new CollectionRuleError(
                "not_found",
                "Destination collection does not exist.",
              );
            }

            const reason = input.reason?.trim();
            if (reason && reason.length > 1000)
              throw new Error("Moderation reason is too long.");
            if (source.ownerId !== actorUser.id && !reason)
              throw new Error("A moderation reason is required.");
            const candidateIds = (
              await tx
                .select({ id: schema.collectionItem.id })
                .from(schema.collectionItem)
                .where(eq(schema.collectionItem.collectionId, source.id))
                .orderBy(asc(schema.collectionItem.id))
            ).map(({ id }) => id);
            for (const id of candidateIds)
              await lockTarget(tx, { type: "collection_item", id });
            // Recheck membership after locking: a concurrent move may have committed.
            const itemIds = candidateIds.length
              ? (
                  await tx
                    .select({ id: schema.collectionItem.id })
                    .from(schema.collectionItem)
                    .where(
                      and(
                        inArray(schema.collectionItem.id, candidateIds),
                        eq(schema.collectionItem.collectionId, source.id),
                      ),
                    )
                    .orderBy(asc(schema.collectionItem.id))
                    .for("update")
                ).map(({ id }) => id)
              : [];
            const before = await collectionDeletionState(tx, source.id);
            const items = await collectionItemDeletionState(tx, itemIds);
            const detachedSpinners =
              !destination && itemIds.length
                ? await tx
                    .select({
                      id: schema.collectionDetailSpinner.id,
                      installedButtonId:
                        schema.collectionDetailSpinner.installedButtonId,
                    })
                    .from(schema.collectionDetailSpinner)
                    .where(
                      and(
                        inArray(
                          schema.collectionDetailSpinner.installedButtonId,
                          itemIds,
                        ),
                        notInArray(schema.collectionDetailSpinner.id, itemIds),
                      ),
                    )
                    .orderBy(asc(schema.collectionDetailSpinner.id))
                    .for("update")
                : [];

            const collectionImages = await tx
              .select({ objectPath: schema.collectionImage.objectPath })
              .from(schema.collectionImage)
              .where(
                eq(schema.collectionImage.collectionId, input.collectionId),
              );
            const itemImages = destination
              ? []
              : await tx
                  .select({ objectPath: schema.collectionItemImage.objectPath })
                  .from(schema.collectionItemImage)
                  .innerJoin(
                    schema.collectionItem,
                    eq(
                      schema.collectionItemImage.collectionItemId,
                      schema.collectionItem.id,
                    ),
                  )
                  .where(
                    eq(schema.collectionItem.collectionId, input.collectionId),
                  );
            await queueObjectDeletions(
              tx,
              [...collectionImages, ...itemImages].map(
                ({ objectPath }) => objectPath,
              ),
            );

            if (destination) {
              await tx
                .update(schema.collectionItem)
                .set({
                  collectionId: destination.id,
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(schema.collectionItem.collectionId, input.collectionId),
                    eq(schema.collectionItem.ownerId, source.ownerId),
                  ),
                );
              await touchCollection(tx, destination.id);
            }
            await tx
              .delete(schema.userCollection)
              .where(eq(schema.userCollection.id, input.collectionId));
            await writeCollectionAudit(audit, tx, {
              actor: input.actor,
              actorUser,
              after: {
                deleted: true,
                destinationCollectionId: destination?.id ?? null,
                deletedItemIds: destination ? [] : itemIds,
                movedItemIds: destination ? itemIds : [],
                detachedSpinnerIds: detachedSpinners.map(({ id }) => id),
                queuedImageCount: new Set(
                  [...collectionImages, ...itemImages].map(
                    ({ objectPath }) => objectPath,
                  ),
                ).size,
              },
              before: { ...before, items, detachedSpinners },
              definition: collectionAudit.collectionDeleted,
              ownerUserId: source.ownerId,
              reason,
              targetId: input.collectionId,
            });
          });
        },
        actorAttributes(input.actor.clerkId, {
          collectionId: input.collectionId,
          destinationCollectionId: input.destinationCollectionId ?? undefined,
        }),
      );
    },
    /**
     * Deletes one item atomically with its audit event and deferred image cleanup.
     *
     * @param input - Confirmed owner or authorized staff deletion request.
     * @rejects When confirmation, authorization, auditing, persistence, or logging fails.
     */
    async deleteItem(input) {
      if (input.confirmed !== true)
        throw new CollectionRuleError(
          "invalid",
          "Collection item deletion confirmation is required.",
        );
      await logger.operation(
        loggerMessages.database.collections.deleteItem,
        async () => {
          await db.transaction(async (tx) => {
            await tx.execute(
              sql`select pg_advisory_xact_lock(hashtextextended(${`account-erasure:${input.actor.clerkId}`}, 0))`,
            );
            const [actorUser] = await tx
              .select({ id: schema.user.id, username: schema.user.username })
              .from(schema.user)
              .where(eq(schema.user.clerkId, input.actor.clerkId));
            if (!actorUser)
              throw new CollectionRuleError(
                "not_found",
                "Collection item does not exist.",
              );
            const [current] = await tx
              .select({ collectionId: schema.collectionItem.collectionId })
              .from(schema.collectionItem)
              .where(eq(schema.collectionItem.id, input.collectionItemId));
            if (!current)
              throw new CollectionRuleError(
                "not_found",
                "Collection item does not exist.",
              );
            // Match whole-collection deletion's parent-before-item lock order.
            await lockTarget(tx, {
              type: "collection",
              id: current.collectionId,
            });
            await tx
              .select({ id: schema.userCollection.id })
              .from(schema.userCollection)
              .where(eq(schema.userCollection.id, current.collectionId))
              .for("update");
            await lockTarget(tx, {
              type: "collection_item",
              id: input.collectionItemId,
            });
            const [item] = await tx
              .select({
                id: schema.collectionItem.id,
                collectionId: schema.collectionItem.collectionId,
                ownerId: schema.collectionItem.ownerId,
                owned: schema.collectionItem.owned,
              })
              .from(schema.collectionItem)
              .where(eq(schema.collectionItem.id, input.collectionItemId))
              .for("update");
            if (
              item?.owned !== true ||
              item?.collectionId !== current.collectionId ||
              (item.ownerId !== actorUser.id &&
                !hasPermission(input.actor, "collections.manage"))
            ) {
              throw new CollectionRuleError(
                "not_found",
                "Collection item does not exist.",
              );
            }
            const reason = input.reason?.trim();
            if (reason && reason.length > 1000)
              throw new Error("Moderation reason is too long.");
            if (item.ownerId !== actorUser.id && !reason)
              throw new Error("A moderation reason is required.");
            // FK link writers lock the button key, not the parent item.
            await tx
              .select({ id: schema.collectionDetailSpinnerButton.id })
              .from(schema.collectionDetailSpinnerButton)
              .where(eq(schema.collectionDetailSpinnerButton.id, item.id))
              .for("update");
            await tx
              .select({ id: schema.collectionDetailSliderPlate.id })
              .from(schema.collectionDetailSliderPlate)
              .where(eq(schema.collectionDetailSliderPlate.id, item.id))
              .for("update");
            await tx
              .select({ id: schema.collectionDetailSliderInsert.id })
              .from(schema.collectionDetailSliderInsert)
              .where(eq(schema.collectionDetailSliderInsert.id, item.id))
              .for("update");
            const detachedSpinners = await tx
              .select({
                id: schema.collectionDetailSpinner.id,
                installedButtonId:
                  schema.collectionDetailSpinner.installedButtonId,
              })
              .from(schema.collectionDetailSpinner)
              .where(
                eq(schema.collectionDetailSpinner.installedButtonId, item.id),
              )
              .orderBy(asc(schema.collectionDetailSpinner.id))
              .for("update");
            const detachedSliders = await tx
              .select({
                id: schema.collectionDetailSlider.id,
                installedInsertId:
                  schema.collectionDetailSlider.installedInsertId,
                installedPlateId:
                  schema.collectionDetailSlider.installedPlateId,
              })
              .from(schema.collectionDetailSlider)
              .where(
                or(
                  eq(schema.collectionDetailSlider.installedPlateId, item.id),
                  eq(schema.collectionDetailSlider.installedInsertId, item.id),
                ),
              )
              .orderBy(asc(schema.collectionDetailSlider.id))
              .for("update");
            const [deletedAssembly] = await tx
              .select({
                installedButtonId:
                  schema.collectionDetailSpinner.installedButtonId,
                installedInsertId:
                  schema.collectionDetailSlider.installedInsertId,
                installedPlateId:
                  schema.collectionDetailSlider.installedPlateId,
                isPrivate: schema.collectionItem.isPrivate,
              })
              .from(schema.collectionItem)
              .leftJoin(
                schema.collectionDetailSpinner,
                eq(schema.collectionItem.id, schema.collectionDetailSpinner.id),
              )
              .leftJoin(
                schema.collectionDetailSlider,
                eq(schema.collectionItem.id, schema.collectionDetailSlider.id),
              )
              .where(eq(schema.collectionItem.id, item.id))
              .limit(1);
            const installedChildren = [
              deletedAssembly?.installedButtonId ?? null,
              deletedAssembly?.installedPlateId ?? null,
              deletedAssembly?.installedInsertId ?? null,
            ].filter((id): id is number => id !== null);
            const installedChildPrivacy = installedChildren.length
              ? await tx
                  .select({
                    id: schema.collectionItem.id,
                    savedIsPrivate: schema.collectionItem.isPrivate,
                  })
                  .from(schema.collectionItem)
                  .where(inArray(schema.collectionItem.id, installedChildren))
              : [];
            const [before] = await collectionItemDeletionState(tx, [item.id]);
            if (!before)
              throw new CollectionRuleError(
                "not_found",
                "Collection item does not exist.",
              );
            const images = await tx
              .select({ objectPath: schema.collectionItemImage.objectPath })
              .from(schema.collectionItemImage)
              .where(eq(schema.collectionItemImage.collectionItemId, item.id));
            await queueObjectDeletions(
              tx,
              images.map(({ objectPath }) => objectPath),
            );
            await tx
              .delete(schema.collectionItem)
              .where(eq(schema.collectionItem.id, item.id));
            for (const spinner of detachedSpinners) {
              await writeCollectionAudit(audit, tx, {
                actor: input.actor,
                actorUser,
                after: { installedButtonId: null },
                before: { installedButtonId: spinner.installedButtonId },
                definition: collectionAudit.itemUpdated,
                ownerUserId: item.ownerId,
                reason,
                targetId: spinner.id,
              });
            }
            for (const slider of detachedSliders) {
              await writeCollectionAudit(audit, tx, {
                actor: input.actor,
                actorUser,
                after: {
                  installedInsertId:
                    slider.installedInsertId === item.id
                      ? null
                      : slider.installedInsertId,
                  installedPlateId:
                    slider.installedPlateId === item.id
                      ? null
                      : slider.installedPlateId,
                },
                before: {
                  installedInsertId: slider.installedInsertId,
                  installedPlateId: slider.installedPlateId,
                },
                definition: collectionAudit.itemUpdated,
                ownerUserId: item.ownerId,
                reason,
                targetId: slider.id,
              });
            }
            for (const child of installedChildPrivacy) {
              await writeCollectionAudit(audit, tx, {
                actor: input.actor,
                actorUser,
                after: {
                  effectiveIsPrivate: child.savedIsPrivate,
                  inheritedFromItemId: null,
                  savedIsPrivate: child.savedIsPrivate,
                },
                before: {
                  effectiveIsPrivate: deletedAssembly?.isPrivate ?? false,
                  inheritedFromItemId: item.id,
                  savedIsPrivate: child.savedIsPrivate,
                },
                definition: collectionAudit.itemUpdated,
                ownerUserId: item.ownerId,
                reason,
                targetId: child.id,
              });
            }
            await touchCollection(tx, item.collectionId);
            await writeCollectionAudit(audit, tx, {
              actor: input.actor,
              actorUser,
              ownerUserId: item.ownerId,
              reason,
              targetId: item.id,
              definition: collectionAudit.itemDeleted,
              before: { ...before, detachedSliders, detachedSpinners },
              after: {
                deleted: true,
                collectionId: item.collectionId,
                detachedSliderIds: detachedSliders.map(({ id }) => id),
                detachedSpinnerIds: detachedSpinners.map(({ id }) => id),
                retainedButtonId: before.installedButtonId ?? null,
                retainedInsertId: before.installedInsertId ?? null,
                retainedPlateId: before.installedPlateId ?? null,
                queuedImageCount: new Set(
                  images.map(({ objectPath }) => objectPath),
                ).size,
              },
            });
          });
        },
        actorAttributes(input.actor.clerkId, {
          collectionItemId: input.collectionItemId,
        }),
      );
    },
    /**
     * Loads valid deletion destinations and the affected item count.
     *
     * @param actor - Actor requesting the deletion choices.
     * @param collectionId - Collection being considered for deletion.
     * @returns Deletion context, or null when the collection is inaccessible.
     * @rejects When the user lookup or database query fails.
     */
    async getDeletionContext(actor, collectionId) {
      const canManage = hasPermission(actor, "collections.manage");
      const actorUser = await users.getByClerkId(actor.clerkId);
      if (!actorUser) return null;
      const [source] = await db
        .select({ ownerId: schema.userCollection.ownerId })
        .from(schema.userCollection)
        .where(eq(schema.userCollection.id, collectionId))
        .limit(1);
      if (!source || (source.ownerId !== actorUser.id && !canManage)) {
        return null;
      }
      const [itemCountRows, collections] = await Promise.all([
        db
          .select({ itemCount: count(schema.collectionItem.id) })
          .from(schema.collectionItem)
          .where(eq(schema.collectionItem.collectionId, collectionId)),
        queryCollections(db, {
          includePrivate: true,
          ownerUserId: source.ownerId,
          viewerCanManage: canManage,
          viewerClerkId: actor.clerkId,
        }),
      ]);
      return {
        destinations: collections.filter(({ id }) => id !== collectionId),
        itemCount: Number(itemCountRows[0]?.itemCount ?? 0),
      };
    },
    /**
     * Returns owned item.
     *
     * @param actor - Authenticated actor.
     * @param collectionItemId - Collection item identifier.
     * @returns Matching owned item, when available.
     * @rejects When the database query fails.
     */
    async getOwnedItem(actor, collectionItemId) {
      const canManage = hasPermission(actor, "collections.manage");
      return (
        (
          await queryOwnedItems(
            db,
            canManage ? undefined : actor.clerkId,
            collectionItemId,
            {
              includeDeparted: true,
              includePrivate: true,
              viewerClerkId: actor.clerkId,
              viewerCanManage: canManage,
            },
          )
        )[0] ?? null
      );
    },
    /**
     * Returns default collection name.
     *
     * @param actorClerkId - Actor clerk identifier.
     * @returns Default collection name synthesized from the owner's username.
     * @rejects When the user profile is incomplete or the database query fails.
     */
    async getDefaultCollectionName(actorClerkId) {
      const [owner] = await db
        .select({ username: schema.user.username })
        .from(schema.user)
        .where(eq(schema.user.clerkId, actorClerkId))
        .limit(1);
      if (!owner?.username) {
        throw new Error("User profile sync is incomplete. Please retry.");
      }
      return `${owner.username}'s Collection`;
    },
    /**
     * Returns owned collection.
     *
     * @param actor - Authenticated actor.
     * @param collectionId - Collection identifier.
     * @returns Matching owned collection, when available.
     * @rejects When the user lookup or database query fails.
     */
    async getOwnedCollection(actor, collectionId) {
      const canManage = hasPermission(actor, "collections.manage");
      const owner = await users.getByClerkId(actor.clerkId);
      if (!owner && !canManage) return null;
      return (
        (
          await queryCollections(db, {
            collectionId,
            includePrivate: true,
            ownerUserId: canManage ? undefined : owner?.id,
            viewerClerkId: actor.clerkId,
            viewerCanManage: canManage,
          })
        )[0] ?? null
      );
    },
    /**
     * Returns public collection.
     *
     * @param input - Public collection lookup and optional viewer.
     * @returns Matching public collection, when available.
     * @rejects When the database query fails.
     */
    async getPublicCollection(input) {
      const { collectionId, ownerUserId, viewer } = input;
      return (
        (
          await queryCollections(db, {
            collectionId,
            includePrivate: hasPermission(viewer, "collections.manage"),
            ownerUserId,
            viewerClerkId: viewer?.clerkId,
            viewerCanManage: hasPermission(viewer, "collections.manage"),
          })
        )[0] ?? null
      );
    },
    /**
     * Lists collection items without excluding an owner's or staff's pending items.
     *
     * @param input - Collection, owner, and optional authenticated viewer.
     * @returns Items visible to the viewer.
     * @rejects When the required catalog data cannot be queried.
     */
    async listCollectionItems(input) {
      return await queryOwnedItems(db, undefined, undefined, {
        collectionId: input.collectionId,
        ownerUserId: input.ownerUserId,
        includePrivate: hasPermission(input.viewer, "collections.manage"),
        viewerClerkId: input.viewer?.clerkId,
        viewerCanManage: hasPermission(input.viewer, "collections.manage"),
      });
    },
    /**
     * Returns public item.
     *
     * @param input - Public collection-item lookup.
     * @returns Matching public item, when available.
     * @rejects When the required catalog data cannot be queried.
     */
    async getPublicItem(input) {
      const { collectionId, collectionItemId, ownerUserId, viewer } = input;
      return (
        (
          await queryOwnedItems(db, undefined, collectionItemId, {
            collectionId,
            includePrivate: hasPermission(viewer, "collections.manage"),
            ownerUserId,
            viewerClerkId: viewer?.clerkId,
            viewerCanManage: hasPermission(viewer, "collections.manage"),
          })
        )[0] ?? null
      );
    },
    /**
     * Loads deduplicated status assignments solely for the authenticated owner.
     * @param actor - Authenticated owner.
     * @returns Current items and latest effective Sold departures.
     * @rejects When the owner-scoped query fails.
     */
    async listOwnedStatusItems(actor) {
      const items = await queryOwnedItems(db, actor.clerkId, undefined, {
        includeDeparted: true,
        includePrivate: true,
        viewerClerkId: actor.clerkId,
      });
      return statusTrendItems(items, false);
    },
    /**
     * Applies anonymous visibility and checks publication when a profile is requested.
     * @param ownerUsername - Exact published username, or omitted for app-wide public items.
     * @returns Public assignments without notes, prices, or private status rows.
     * @rejects When the profile or item query fails.
     */
    async listPublicStatusItems(ownerUsername) {
      let ownerUserId: number | undefined;
      if (ownerUsername !== undefined) {
        const [owner] = await db
          .select({ id: schema.user.id })
          .from(schema.user)
          .innerJoin(
            schema.userSettings,
            eq(schema.userSettings.userId, schema.user.id),
          )
          .where(
            and(
              eq(schema.user.username, ownerUsername),
              eq(schema.userSettings.isProfilePublic, true),
              eq(schema.userSettings.publishTrends, true),
            ),
          )
          .limit(1);
        if (!owner) return [];
        ownerUserId = owner.id;
      }
      return statusTrendItems(
        await queryOwnedItems(db, undefined, undefined, {
          ownerUserId,
          publicOnly: true,
          includeDeparted: true,
          includePublicDeparted: true,
        }),
        true,
      );
    },
    /**
     * Lists collection items owned by the actor.
     *
     * @param actor - Authenticated actor.
     * @param collectionId - Collection identifier.
     * @param options - Listing options.
     * @returns Owned collection items visible to the actor.
     * @rejects When the required catalog data cannot be queried.
     */
    async listOwned(actor, collectionId, options = {}) {
      return await queryOwnedItems(db, actor.clerkId, undefined, {
        collectionId,
        includeDeparted: options.includeDeparted,
        includePrivate: true,
        viewerClerkId: actor.clerkId,
        viewerCanManage: hasPermission(actor, "collections.manage"),
      });
    },
    /**
     * Lists owned collections.
     *
     * @param actor - Authenticated actor.
     * @returns Matching owned collections.
     * @rejects When the required catalog data cannot be queried.
     */
    async listOwnedCollections(actor) {
      const owner = await users.getByClerkId(actor.clerkId);
      if (!owner) return [];
      return await queryCollections(db, {
        includePrivate: true,
        ownerUserId: owner.id,
        viewerClerkId: actor.clerkId,
        viewerCanManage: hasPermission(actor, "collections.manage"),
      });
    },
    /**
     * Lists product items.
     *
     * @param productId - Product identifier.
     * @param viewer - Optional catalog viewer.
     * @returns Matching product items.
     * @rejects When the required catalog data cannot be queried.
     */
    async listProductItems(productId, viewer) {
      return await queryOwnedItems(db, undefined, undefined, {
        productId,
        publicOnly: true,
        viewerClerkId: viewer?.clerkId,
        viewerCanManage: hasPermission(viewer, "collections.manage"),
      });
    },
    /**
     * Lists owners with public collections or items.
     *
     * @param viewer - Optional catalog viewer.
     * @param ownerUserId - Only this owner, when given.
     * @returns Matching owners.
     * @rejects When the required catalog data cannot be queried.
     */
    async listOwners(viewer, ownerUserId) {
      const [items, collections] = await Promise.all([
        queryOwnedItems(db, undefined, undefined, {
          ownerUserId,
          publicOnly: true,
          viewerClerkId: viewer?.clerkId,
          viewerCanManage: hasPermission(viewer, "collections.manage"),
        }),
        queryCollections(db, {
          ownerUserId,
          publicOnly: true,
          viewerClerkId: viewer?.clerkId,
          viewerCanManage: hasPermission(viewer, "collections.manage"),
        }),
      ]);
      const ownerIds = [
        ...new Set(collections.map(({ ownerUserId }) => ownerUserId)),
      ];
      if (!ownerIds.length) return [];
      const owners = await db
        .select({
          imageUrl: schema.user.imageUrl,
          isProfilePublic: schema.userSettings.isProfilePublic,
          userId: schema.user.id,
          username: schema.user.username,
          publishTrends: schema.userSettings.publishTrends,
        })
        .from(schema.user)
        .leftJoin(
          schema.userSettings,
          eq(schema.userSettings.userId, schema.user.id),
        )
        .where(inArray(schema.user.id, ownerIds));
      return owners
        .map((owner) => {
          const ownerItems = items.filter(
            ({ ownerUserId }) => ownerUserId === owner.userId,
          );
          return {
            collections: collections.filter(
              ({ ownerUserId }) => ownerUserId === owner.userId,
            ),
            itemCount: ownerItems.length,
            items: ownerItems,
            imageUrl: owner.isProfilePublic ? owner.imageUrl : null,
            isProfilePublic: owner.isProfilePublic ?? false,
            publishTrends:
              (owner.isProfilePublic ?? false) &&
              (owner.publishTrends ?? false),
            userId: owner.userId,
            username: owner.isProfilePublic ? owner.username : null,
          };
        })
        .sort((left, right) =>
          left.username && right.username
            ? left.username.localeCompare(right.username)
            : left.username
              ? -1
              : right.username
                ? 1
                : left.userId - right.userId,
        );
    },
    /**
     * Sets collection visibility.
     *
     * @param input - Collection, visibility state, actor, and optional moderation reason.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async setCollectionVisibility(input) {
      const canManage = hasPermission(input.actor, "collections.manage");
      const actorUser = await users.getByClerkId(input.actor.clerkId);
      if (!actorUser)
        throw new CollectionRuleError(
          "not_found",
          "Collection does not exist.",
        );
      await db.transaction(async (tx) => {
        const [collection] = await tx
          .select({
            description: schema.userCollection.description,
            isPrivate: schema.userCollection.isPrivate,
            name: schema.userCollection.name,
            ownerId: schema.userCollection.ownerId,
            privatedByClerkId: schema.userCollection.privatedByClerkId,
            summary: schema.userCollection.summary,
          })
          .from(schema.userCollection)
          .where(eq(schema.userCollection.id, input.collectionId))
          .limit(1);
        if (
          !collection ||
          (collection.ownerId !== actorUser.id && !canManage)
        ) {
          throw new CollectionRuleError(
            "not_found",
            "Collection does not exist.",
          );
        }
        const actorIsModerating = collection.ownerId !== actorUser.id;
        if (
          !input.isPrivate &&
          collection.privatedByClerkId &&
          collection.privatedByClerkId !== input.actor.clerkId &&
          !actorIsModerating
        ) {
          throw new CollectionRuleError(
            "conflict",
            "Collection is private by an administrator.",
          );
        }
        if (collection.isPrivate && !input.isPrivate) {
          await assertCollectionAssembliesMayBePublic(tx, input.collectionId);
        }
        const before = {
          description: collection.description,
          id: input.collectionId,
          isPrivate: collection.isPrivate,
          name: collection.name,
          summary: collection.summary,
        };
        await tx
          .update(schema.userCollection)
          .set(
            privacyUpdate({
              actorClerkId: input.actor.clerkId,
              actorIsModerating,
              isPrivate: input.isPrivate,
              reason: input.reason,
            }),
          )
          .where(eq(schema.userCollection.id, input.collectionId));
        await writeCollectionAudit(audit, tx, {
          actor: input.actor,
          actorUser,
          after: { ...before, isPrivate: input.isPrivate },
          before,
          definition: collectionAudit.collectionVisibilityChanged,
          ownerUserId: collection.ownerId,
          reason: input.reason,
          targetId: input.collectionId,
        });
      });
    },
    /**
     * Updates collection.
     *
     * @param input - Collection identifier, replacement values, and authenticated actor.
     * @returns Updated collection.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async updateCollection(input) {
      return await logger.operation(
        loggerMessages.database.collections.update,
        async () => {
          const canManage = hasPermission(input.actor, "collections.manage");
          const actorUser = await users.getByClerkId(input.actor.clerkId);
          if (!actorUser)
            throw new CollectionRuleError(
              "not_found",
              "Collection does not exist.",
            );
          const current = await db.transaction(async (tx) => {
            const [row] = await tx
              .select({
                description: schema.userCollection.description,
                isPrivate: schema.userCollection.isPrivate,
                name: schema.userCollection.name,
                ownerId: schema.userCollection.ownerId,
                privatedByClerkId: schema.userCollection.privatedByClerkId,
                summary: schema.userCollection.summary,
              })
              .from(schema.userCollection)
              .where(eq(schema.userCollection.id, input.collectionId))
              .limit(1)
              .for("update");
            if (!row || (row.ownerId !== actorUser.id && !canManage)) {
              throw new CollectionRuleError(
                "not_found",
                "Collection does not exist.",
              );
            }
            // Read under the row lock, so a concurrent edit is not written back.
            const isPrivate = input.isPrivate ?? row.isPrivate;
            const actorIsModerating = row.ownerId !== actorUser.id;
            if (
              !isPrivate &&
              row.privatedByClerkId &&
              row.privatedByClerkId !== input.actor.clerkId &&
              !actorIsModerating
            ) {
              throw new CollectionRuleError(
                "conflict",
                "Collection is private by an administrator.",
              );
            }
            if (row.isPrivate && !isPrivate) {
              await assertCollectionAssembliesMayBePublic(
                tx,
                input.collectionId,
              );
            }
            const values = validatedCollectionValues({
              description:
                input.description === undefined
                  ? row.description
                  : input.description,
              isPrivate,
              name: input.name ?? row.name,
              summary:
                input.summary === undefined ? row.summary : input.summary,
            });
            const before = {
              description: row.description,
              id: input.collectionId,
              isPrivate: row.isPrivate,
              name: row.name,
              summary: row.summary,
            };
            await tx
              .update(schema.userCollection)
              .set({
                ...values,
                ...(isPrivate === row.isPrivate
                  ? { updatedAt: new Date() }
                  : privacyUpdate({
                      actorClerkId: input.actor.clerkId,
                      actorIsModerating,
                      isPrivate: isPrivate,
                      reason: input.reason,
                    })),
              })
              .where(eq(schema.userCollection.id, input.collectionId))
              .catch(mapCollectionConstraint);
            const after = {
              description: values.description,
              id: input.collectionId,
              isPrivate: isPrivate,
              name: values.name,
              summary: values.summary,
            };
            await writeCollectionAudit(audit, tx, {
              actor: input.actor,
              actorUser,
              after,
              before,
              definition: collectionAudit.collectionUpdated,
              ownerUserId: row.ownerId,
              reason: input.reason,
              targetId: input.collectionId,
            });
            if (isPrivate !== row.isPrivate) {
              await writeCollectionAudit(audit, tx, {
                actor: input.actor,
                actorUser,
                after,
                before,
                definition: collectionAudit.collectionVisibilityChanged,
                ownerUserId: row.ownerId,
                reason: input.reason,
                targetId: input.collectionId,
              });
            }
            return row;
          });
          const collection = (
            await queryCollections(db, {
              collectionId: input.collectionId,
              includePrivate: true,
              ownerUserId: current.ownerId,
              viewerClerkId: input.actor.clerkId,
              viewerCanManage: canManage,
            })
          )[0];
          if (!collection) throw new Error("Failed to load collection.");
          return collection;
        },
        actorAttributes(input.actor.clerkId, {
          collectionId: input.collectionId,
        }),
      );
    },
    /**
     * Sets item visibility.
     *
     * @param input - Collection item, visibility state, actor, and optional moderation reason.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async setItemVisibility(input) {
      const actorUser = await users.getByClerkId(input.actor.clerkId);
      if (!actorUser)
        throw new CollectionRuleError(
          "not_found",
          "Collection item does not exist.",
        );
      await db.transaction(async (tx) => {
        await applyItemVisibility(tx, input, actorUser);
      });
    },
    /**
     * Updates item.
     *
     * @param input - Collection item, editable overrides, and authenticated actor.
     * @rejects When validation, authorization, persistence, auditing, or operation logging fails.
     */
    async updateItem(input) {
      await logger.operation(
        loggerMessages.database.collections.updateItem,
        async () => {
          const canManage = hasPermission(input.actor, "collections.manage");
          const owner = await users.getByClerkId(input.actor.clerkId);
          if (!owner)
            throw new CollectionRuleError(
              "not_found",
              "Collection item does not exist.",
            );
          await db.transaction(async (tx) => {
            const [item] = await tx
              .select({
                approvalStatus: schema.collectionItem.approvalStatus,
                bodyMagnetLayout: schema.productDetailSlider.magnetLayout,
                buttonProductId:
                  schema.collectionDetailSpinnerButton.productSpinnerButtonId,
                collectionId: schema.collectionItem.collectionId,
                description: schema.collectionItem.description,
                displayName: schema.collectionItem.displayName,
                serialNumber: schema.collectionItem.serialNumber,
                installedButtonId:
                  schema.collectionDetailSpinner.installedButtonId,
                installedInsertId:
                  schema.collectionDetailSlider.installedInsertId,
                installedPlateId:
                  schema.collectionDetailSlider.installedPlateId,
                includedInsertProductId:
                  schema.productDetailSlider.includedInsertProductId,
                isPrivate: schema.collectionItem.isPrivate,
                magnetConfiguration:
                  schema.collectionDetailSlider.magnetConfiguration,
                usesInserts: schema.productDetailSlider.usesInserts,
                ownerId: schema.collectionItem.ownerId,
                fountainPenProductId:
                  schema.collectionDetailFountainPen.productFountainPenId,
                nibProductId: schema.collectionDetailNib.productNibId,
                installedNibId:
                  schema.collectionDetailFountainPen
                    .installedNibCollectionItemId,
                penProductId: schema.collectionDetailPen.productPenId,
                penActuatorProductId:
                  schema.collectionDetailPenActuator.productPenActuatorId,
                penClipProductId:
                  schema.collectionDetailPenClip.productPenClipId,
                penMechanismProductId:
                  schema.collectionDetailPenMechanism.productPenMechanismId,
                penTipProductId: schema.collectionDetailPenTip.productPenTipId,
                penTopCapProductId:
                  schema.collectionDetailPenTopCap.productPenTopCapId,
                installedRefillOfferingId:
                  schema.collectionDetailPen.installedRefillOfferingId,
                installedRefillProductId:
                  schema.collectionDetailPen.installedRefillProductId,
                sliderProductId: schema.collectionDetailSlider.productSliderId,
                sliderInsertProductId:
                  schema.collectionDetailSliderInsert.productSliderInsertId,
                sliderPlateProductId:
                  schema.collectionDetailSliderPlate.productSliderPlateId,
                spinnerProductId:
                  schema.collectionDetailSpinner.productSpinnerId,
              })
              .from(schema.collectionItem)
              .leftJoin(
                schema.collectionDetailSpinner,
                eq(schema.collectionItem.id, schema.collectionDetailSpinner.id),
              )
              .leftJoin(
                schema.collectionDetailSpinnerButton,
                eq(
                  schema.collectionItem.id,
                  schema.collectionDetailSpinnerButton.id,
                ),
              )
              .leftJoin(
                schema.collectionDetailSlider,
                eq(schema.collectionItem.id, schema.collectionDetailSlider.id),
              )
              .leftJoin(
                schema.productDetailSlider,
                eq(
                  schema.collectionDetailSlider.productSliderId,
                  schema.productDetailSlider.id,
                ),
              )
              .leftJoin(
                schema.collectionDetailSliderPlate,
                eq(
                  schema.collectionItem.id,
                  schema.collectionDetailSliderPlate.id,
                ),
              )
              .leftJoin(
                schema.collectionDetailSliderInsert,
                eq(
                  schema.collectionItem.id,
                  schema.collectionDetailSliderInsert.id,
                ),
              )
              .leftJoin(
                schema.collectionDetailFountainPen,
                eq(
                  schema.collectionItem.id,
                  schema.collectionDetailFountainPen.id,
                ),
              )
              .leftJoin(
                schema.collectionDetailNib,
                eq(schema.collectionItem.id, schema.collectionDetailNib.id),
              )
              .leftJoin(
                schema.collectionDetailPen,
                eq(schema.collectionItem.id, schema.collectionDetailPen.id),
              )
              .leftJoin(
                schema.collectionDetailPenActuator,
                eq(
                  schema.collectionItem.id,
                  schema.collectionDetailPenActuator.id,
                ),
              )
              .leftJoin(
                schema.collectionDetailPenClip,
                eq(schema.collectionItem.id, schema.collectionDetailPenClip.id),
              )
              .leftJoin(
                schema.collectionDetailPenMechanism,
                eq(
                  schema.collectionItem.id,
                  schema.collectionDetailPenMechanism.id,
                ),
              )
              .leftJoin(
                schema.collectionDetailPenTip,
                eq(schema.collectionItem.id, schema.collectionDetailPenTip.id),
              )
              .leftJoin(
                schema.collectionDetailPenTopCap,
                eq(
                  schema.collectionItem.id,
                  schema.collectionDetailPenTopCap.id,
                ),
              )
              .where(
                and(
                  eq(schema.collectionItem.id, input.collectionItemId),
                  canManage
                    ? undefined
                    : owner
                      ? eq(schema.collectionItem.ownerId, owner.id)
                      : sql`false`,
                ),
              )
              .for("update", { of: schema.collectionItem })
              .limit(1);
            const productId =
              item?.spinnerProductId ??
              item?.buttonProductId ??
              item?.sliderProductId ??
              item?.sliderPlateProductId ??
              item?.sliderInsertProductId ??
              item?.fountainPenProductId ??
              item?.nibProductId ??
              item?.penProductId ??
              item?.penActuatorProductId ??
              item?.penClipProductId ??
              item?.penMechanismProductId ??
              item?.penTipProductId ??
              item?.penTopCapProductId ??
              null;
            if (!item || productId === null) {
              throw new CollectionRuleError(
                "not_found",
                "Collection item does not exist.",
              );
            }
            if (
              (input.metadata !== undefined || input.ownership !== undefined) &&
              item.ownerId !== owner.id
            ) {
              throw new Error("Only the item owner can change metadata.");
            }
            const itemMaterials = await tx
              .select({
                materialId: schema.collectionItemMaterial.materialId,
                materialSpecificId:
                  schema.collectionItemMaterial.materialSpecificId,
              })
              .from(schema.collectionItemMaterial)
              .where(
                eq(
                  schema.collectionItemMaterial.collectionItemId,
                  input.collectionItemId,
                ),
              );
            const ownershipBefore = input.ownership
              ? await tx
                  .select()
                  .from(schema.collectionItemOwnershipPeriod)
                  .where(
                    eq(
                      schema.collectionItemOwnershipPeriod.collectionItemId,
                      input.collectionItemId,
                    ),
                  )
                  .orderBy(
                    asc(
                      schema.collectionItemOwnershipPeriod.effectiveStartDate,
                    ),
                    asc(schema.collectionItemOwnershipPeriod.id),
                  )
              : [];
            const before = {
              ...(item.fountainPenProductId != null || item.nibProductId != null
                ? await fountainPenItemAuditState(tx, input.collectionItemId)
                : {}),
              ...(item.penProductId != null
                ? {
                    installedPenActuations:
                      await installedPenActuationAuditState(
                        tx,
                        input.collectionItemId,
                      ),
                  }
                : {}),
              collectionId: item.collectionId,
              description: item.description,
              displayName: item.displayName,
              id: input.collectionItemId,
              installedButtonId: item.installedButtonId,
              installedInsertId: item.installedInsertId,
              installedPlateId: item.installedPlateId,
              magnetConfiguration: item.magnetConfiguration,
              installedRefillOfferingId: item.installedRefillOfferingId,
              installedRefillProductId: item.installedRefillProductId,
              isPrivate: item.isPrivate,
              materials: itemMaterials,
              serialNumber: item.serialNumber,
            };

            const targetCollectionId = input.collectionId ?? item.collectionId;
            const [targetCollection] = await tx
              .select({
                id: schema.userCollection.id,
                isPrivate: schema.userCollection.isPrivate,
              })
              .from(schema.userCollection)
              .where(
                and(
                  eq(schema.userCollection.id, targetCollectionId),
                  eq(schema.userCollection.ownerId, item.ownerId),
                ),
              )
              .limit(1);
            if (!targetCollection)
              throw new CollectionRuleError(
                "not_found",
                "Collection does not exist.",
              );

            if (item.collectionId !== targetCollectionId) {
              const linkedItemIds = new Set([input.collectionItemId]);
              if (item.installedButtonId !== null) {
                linkedItemIds.add(item.installedButtonId);
              }
              if (item.installedPlateId !== null) {
                linkedItemIds.add(item.installedPlateId);
              }
              if (item.installedInsertId !== null) {
                linkedItemIds.add(item.installedInsertId);
              }
              const linkedSpinners = await tx
                .select({ id: schema.collectionDetailSpinner.id })
                .from(schema.collectionDetailSpinner)
                .where(
                  eq(
                    schema.collectionDetailSpinner.installedButtonId,
                    input.collectionItemId,
                  ),
                );
              for (const { id } of linkedSpinners) linkedItemIds.add(id);
              const linkedSliders = await tx
                .select({
                  id: schema.collectionDetailSlider.id,
                  installedInsertId:
                    schema.collectionDetailSlider.installedInsertId,
                  installedPlateId:
                    schema.collectionDetailSlider.installedPlateId,
                })
                .from(schema.collectionDetailSlider)
                .where(
                  or(
                    eq(
                      schema.collectionDetailSlider.installedPlateId,
                      input.collectionItemId,
                    ),
                    eq(
                      schema.collectionDetailSlider.installedInsertId,
                      input.collectionItemId,
                    ),
                  ),
                );
              for (const slider of linkedSliders) {
                linkedItemIds.add(slider.id);
                if (slider.installedPlateId !== null)
                  linkedItemIds.add(slider.installedPlateId);
                if (slider.installedInsertId !== null)
                  linkedItemIds.add(slider.installedInsertId);
              }
              if (
                item.penProductId != null ||
                item.penActuatorProductId != null ||
                item.penClipProductId != null ||
                item.penMechanismProductId != null ||
                item.penTipProductId != null ||
                item.penTopCapProductId != null
              ) {
                const linkedPenParents = await tx
                  .select({
                    collectionItemId:
                      schema.collectionItemInstalledPenPart.penCollectionItemId,
                  })
                  .from(schema.collectionItemInstalledPenPart)
                  .where(
                    eq(
                      schema.collectionItemInstalledPenPart
                        .partCollectionItemId,
                      input.collectionItemId,
                    ),
                  );
                for (const selection of linkedPenParents) {
                  linkedItemIds.add(selection.collectionItemId);
                }
                const linkedPenParts = await tx
                  .select({
                    installedPartCollectionItemId:
                      schema.collectionItemInstalledPenPart
                        .partCollectionItemId,
                  })
                  .from(schema.collectionItemInstalledPenPart)
                  .where(
                    inArray(
                      schema.collectionItemInstalledPenPart.penCollectionItemId,
                      [...linkedItemIds],
                    ),
                  );
                for (const selection of linkedPenParts) {
                  if (selection.installedPartCollectionItemId !== null) {
                    linkedItemIds.add(selection.installedPartCollectionItemId);
                  }
                }
              }
              if (
                item.fountainPenProductId != null ||
                item.nibProductId != null
              ) {
                const fountainLinks = await tx
                  .select({
                    id: schema.collectionDetailFountainPen.id,
                    nibId:
                      schema.collectionDetailFountainPen
                        .installedNibCollectionItemId,
                  })
                  .from(schema.collectionDetailFountainPen)
                  .where(
                    or(
                      eq(
                        schema.collectionDetailFountainPen.id,
                        input.collectionItemId,
                      ),
                      eq(
                        schema.collectionDetailFountainPen
                          .installedNibCollectionItemId,
                        input.collectionItemId,
                      ),
                    ),
                  );
                for (const link of fountainLinks) {
                  linkedItemIds.add(link.id);
                  if (link.nibId !== null) linkedItemIds.add(link.nibId);
                }
              }
              await tx
                .update(schema.collectionItem)
                .set({
                  collectionId: targetCollectionId,
                  updatedAt: new Date(),
                })
                .where(inArray(schema.collectionItem.id, [...linkedItemIds]));
              await Promise.all([
                touchCollection(tx, item.collectionId),
                touchCollection(tx, targetCollectionId),
              ]);
            }

            if (item.fountainPenProductId != null) {
              await writeFountainPenItem(
                tx,
                input.collectionItemId,
                productId,
                input.fountainPen,
                item.ownerId,
                input.collectionId ?? item.collectionId,
                false,
              );
              if (
                item.approvalStatus === "approved" &&
                !(input.isPrivate ?? item.isPrivate) &&
                !targetCollection.isPrivate
              ) {
                if (input.fountainPen?.nib?.mode === "owned")
                  await assertAssemblyComponentsMayBePublic(tx, {
                    componentIds: [
                      input.fountainPen.nib.ownedNibCollectionItemId,
                    ],
                    operation: "install",
                  });
                await assertFountainPenNibsMayBePublic(tx, [
                  input.collectionItemId,
                ]);
              }
            } else if (input.fountainPen !== undefined)
              throw new CollectionRuleError(
                "invalid",
                "Only fountain pens may declare installed nib choices.",
              );
            if (item.nibProductId != null)
              await writeNibItem(
                tx,
                input.collectionItemId,
                productId,
                input.nib,
                false,
              );
            else if (input.nib !== undefined)
              throw new CollectionRuleError(
                "invalid",
                "Only nibs may declare nib choices.",
              );
            if (
              input.materialAssignmentIds !== undefined &&
              item.fountainPenProductId == null
            )
              throw new CollectionRuleError(
                "invalid",
                "Only fountain pens support multiple material selections.",
              );
            const selectedMaterial = await updateCollectionItemSnapshot(tx, {
              collectionItemId: input.collectionItemId,
              customFinish: input.customFinish,
              finishOptionId: input.finishOptionId,
              materialAssignmentId: input.materialAssignmentId,
              materialAssignmentIds: input.materialAssignmentIds,
              productId,
            });
            const itemFields = {
              ...(input.description !== undefined
                ? {
                    description: normalizeOptionalDescription(
                      input.description,
                    ),
                  }
                : {}),
              ...(input.displayName !== undefined
                ? { displayName: input.displayName.trim() }
                : {}),
              ...(input.serialNumber !== undefined
                ? { serialNumber: normalizeOptionalText(input.serialNumber) }
                : {}),
            };
            if (Object.keys(itemFields).length > 0)
              await tx
                .update(schema.collectionItem)
                .set(itemFields)
                .where(eq(schema.collectionItem.id, input.collectionItemId));

            if (
              input.installedPenPartCollectionItemIds !== undefined ||
              input.installedPenActuations !== undefined
            ) {
              const retainedParts =
                input.installedPenPartCollectionItemIds === undefined
                  ? await tx
                      .select({
                        id: schema.collectionItemInstalledPenPart
                          .partCollectionItemId,
                      })
                      .from(schema.collectionItemInstalledPenPart)
                      .where(
                        eq(
                          schema.collectionItemInstalledPenPart
                            .penCollectionItemId,
                          input.collectionItemId,
                        ),
                      )
                  : [];
              await replaceInstalledPenParts(tx, {
                collectionId: targetCollectionId,
                collectionItemId: input.collectionItemId,
                ownerId: item.ownerId,
                productId,
                partCollectionItemIds:
                  input.installedPenPartCollectionItemIds ??
                  retainedParts.map(({ id }) => id),
                customizationConfirmedPartCollectionItemIds:
                  input.customizationConfirmedPartCollectionItemIds,
                installedPenActuations: input.installedPenActuations,
              });
            }

            if (
              input.installedRefillProductId !== undefined ||
              input.installedRefillOfferingId !== undefined
            ) {
              if (item.penProductId === null) {
                throw new CollectionRuleError(
                  "invalid",
                  "Collection item is not a Pen.",
                );
              }
              // An unchanged refill stays editable after its product turns private.
              if (
                input.installedRefillProductId !== item.installedRefillProductId
              )
                await assertVisibleProducts(tx, input.actor, [
                  input.installedRefillProductId,
                ]);
              await tx
                .update(schema.collectionDetailPen)
                .set({
                  installedRefillOfferingId:
                    input.installedRefillOfferingId ?? null,
                  installedRefillProductId:
                    input.installedRefillProductId ?? null,
                })
                .where(
                  eq(schema.collectionDetailPen.id, input.collectionItemId),
                )
                .catch(mapCollectionConstraint);
            }

            if (item.spinnerProductId !== null && input.bearing !== undefined) {
              await tx
                .update(schema.collectionDetailSpinner)
                .set({ bearing: normalizeOptionalText(input.bearing) })
                .where(
                  eq(schema.collectionDetailSpinner.id, input.collectionItemId),
                );
            }

            if (input.installedButton !== undefined) {
              if (item.spinnerProductId === null) {
                throw new CollectionRuleError(
                  "invalid",
                  "Collection item is not a spinner.",
                );
              }
              if (input.installedButton !== null) {
                const [button] = await tx
                  .select({
                    approvalStatus: schema.collectionItem.approvalStatus,
                    id: schema.collectionDetailSpinnerButton.id,
                    ownerId: schema.collectionItem.ownerId,
                    productId:
                      schema.collectionDetailSpinnerButton
                        .productSpinnerButtonId,
                  })
                  .from(schema.collectionDetailSpinnerButton)
                  .innerJoin(
                    schema.collectionItem,
                    eq(
                      schema.collectionDetailSpinnerButton.id,
                      schema.collectionItem.id,
                    ),
                  )
                  .where(
                    and(
                      eq(
                        schema.collectionDetailSpinnerButton.id,
                        input.installedButton.collectionItemId,
                      ),
                      eq(schema.collectionItem.ownerId, item.ownerId),
                      eq(schema.collectionItem.owned, true),
                    ),
                  )
                  .limit(1);
                if (!button) {
                  throw new CollectionRuleError(
                    "not_found",
                    "Installed button does not exist.",
                  );
                }
                if (
                  item.approvalStatus === "approved" &&
                  !item.isPrivate &&
                  !targetCollection.isPrivate
                ) {
                  await assertAssemblyComponentsMayBePublic(tx, {
                    componentIds: [button.id],
                    operation: "install",
                  });
                }
                await tx
                  .update(schema.collectionItem)
                  .set({
                    collectionId: targetCollectionId,
                    updatedAt: new Date(),
                  })
                  .where(eq(schema.collectionItem.id, button.id));
                const buttonMaterial = await updateCollectionItemSnapshot(tx, {
                  ...input.installedButton,
                  productId: button.productId,
                });
                await writeCollectionAudit(audit, tx, {
                  actor: input.actor,
                  actorUser: owner,
                  after: {
                    id: button.id,
                    materialAssignmentId:
                      input.installedButton.materialAssignmentId ?? null,
                    ...buttonMaterial,
                  },
                  definition: collectionAudit.itemUpdated,
                  ownerUserId: item.ownerId,
                  reason: input.reason,
                  targetId: button.id,
                });
              }
              try {
                await tx
                  .update(schema.collectionDetailSpinner)
                  .set({
                    installedButtonId:
                      input.installedButton?.collectionItemId ?? null,
                  })
                  .where(
                    eq(
                      schema.collectionDetailSpinner.id,
                      input.collectionItemId,
                    ),
                  );
              } catch (error) {
                if (
                  uniqueConstraint(error) ===
                  "collection_detail_spinner_installed_button_unique"
                ) {
                  throw new CollectionButtonAlreadyInstalledError();
                }
                throw error;
              }
            }
            let normalizedMagnetConfiguration = item.magnetConfiguration;
            if (
              input.installedPlate !== undefined ||
              input.installedInsert !== undefined ||
              input.magnetConfiguration !== undefined
            ) {
              if (item.sliderProductId === null) {
                throw new CollectionRuleError(
                  "invalid",
                  "Collection item is not a slider.",
                );
              }
              if (
                input.installedInsert !== undefined &&
                input.installedInsert !== null &&
                item.usesInserts !== true
              ) {
                throw new CollectionRuleError(
                  "invalid",
                  "This slider does not use inserts.",
                );
              }
              const installedPlateId =
                input.installedPlate === undefined
                  ? item.installedPlateId
                  : (input.installedPlate?.collectionItemId ?? null);
              const installedInsertId =
                input.installedInsert === undefined
                  ? item.installedInsertId
                  : (input.installedInsert?.collectionItemId ?? null);
              for (const candidate of [
                input.installedPlate !== undefined &&
                input.installedPlate !== null &&
                input.installedPlate.collectionItemId !== item.installedPlateId
                  ? {
                      collectionItemId: input.installedPlate.collectionItemId,
                      componentType: "plate" as const,
                    }
                  : null,
                input.installedInsert !== undefined &&
                input.installedInsert !== null &&
                input.installedInsert.collectionItemId !==
                  item.installedInsertId
                  ? {
                      collectionItemId: input.installedInsert.collectionItemId,
                      componentType: "insert" as const,
                    }
                  : null,
              ]) {
                if (!candidate) continue;
                const component = await validateSliderComponentInstallation(
                  tx,
                  {
                    ...candidate,
                    ownerId: item.ownerId,
                    sliderCollectionItemId: input.collectionItemId,
                    parentIsPublic:
                      item.approvalStatus === "approved" &&
                      !item.isPrivate &&
                      !targetCollection.isPrivate,
                  },
                );
                await tx
                  .update(schema.collectionItem)
                  .set({
                    collectionId: targetCollectionId,
                    updatedAt: new Date(),
                  })
                  .where(eq(schema.collectionItem.id, component.id));
              }
              const currentLayout = await sliderMagnetLayoutForAssembly(tx, {
                bodyMagnetLayout: item.bodyMagnetLayout,
                includedInsertProductId: item.includedInsertProductId,
                installedInsertId: item.installedInsertId,
              });
              const nextLayout = await sliderMagnetLayoutForAssembly(tx, {
                bodyMagnetLayout: item.bodyMagnetLayout,
                includedInsertProductId: item.includedInsertProductId,
                installedInsertId,
              });
              normalizedMagnetConfiguration =
                input.magnetConfiguration !== undefined
                  ? input.magnetConfiguration
                  : currentLayout === nextLayout
                    ? item.magnetConfiguration
                    : null;
              if (
                normalizedMagnetConfiguration &&
                (!nextLayout ||
                  !sliderMagnetConfigurationIsValid(
                    normalizedMagnetConfiguration,
                    nextLayout,
                  ))
              ) {
                throw new CollectionRuleError(
                  "invalid",
                  "Slider magnet configuration does not match its layout.",
                );
              }
              try {
                await tx
                  .update(schema.collectionDetailSlider)
                  .set({
                    installedInsertId,
                    installedPlateId,
                    magnetConfiguration: normalizedMagnetConfiguration,
                  })
                  .where(
                    eq(
                      schema.collectionDetailSlider.id,
                      input.collectionItemId,
                    ),
                  );
              } catch (error) {
                const constraint = uniqueConstraint(error);
                if (
                  constraint ===
                    "collection_detail_slider_installed_plate_unique" ||
                  constraint ===
                    "collection_detail_slider_installed_insert_unique"
                ) {
                  throw new CollectionSliderComponentAlreadyInstalledError();
                }
                throw error;
              }
            }
            const membershipChanges = [
              input.fountainPen === undefined
                ? null
                : {
                    beforeId: item.installedNibId ?? null,
                    afterId:
                      input.fountainPen.nib?.mode === "owned"
                        ? input.fountainPen.nib.ownedNibCollectionItemId
                        : null,
                  },
              input.installedButton === undefined
                ? null
                : {
                    afterId: input.installedButton?.collectionItemId ?? null,
                    beforeId: item.installedButtonId,
                  },
              input.installedPlate === undefined
                ? null
                : {
                    afterId: input.installedPlate?.collectionItemId ?? null,
                    beforeId: item.installedPlateId,
                  },
              input.installedInsert === undefined
                ? null
                : {
                    afterId: input.installedInsert?.collectionItemId ?? null,
                    beforeId: item.installedInsertId,
                  },
            ].filter(
              (change): change is NonNullable<typeof change> =>
                change !== null && change.afterId !== change.beforeId,
            );
            const changedComponentIds = [
              ...new Set(
                membershipChanges.flatMap(({ afterId, beforeId }) =>
                  [beforeId, afterId].filter((id): id is number => id !== null),
                ),
              ),
            ];
            const savedPrivacyById = new Map(
              changedComponentIds.length
                ? (
                    await tx
                      .select({
                        id: schema.collectionItem.id,
                        isPrivate: schema.collectionItem.isPrivate,
                      })
                      .from(schema.collectionItem)
                      .where(
                        inArray(schema.collectionItem.id, changedComponentIds),
                      )
                  ).map((component) => [component.id, component.isPrivate])
                : [],
            );
            for (const { afterId, beforeId } of membershipChanges) {
              if (beforeId !== null) {
                const savedIsPrivate = savedPrivacyById.get(beforeId) ?? false;
                await writeCollectionAudit(audit, tx, {
                  actor: input.actor,
                  actorUser: owner,
                  after: {
                    effectiveIsPrivate: savedIsPrivate,
                    inheritedFromItemId: null,
                    savedIsPrivate,
                  },
                  before: {
                    effectiveIsPrivate: item.isPrivate,
                    inheritedFromItemId: input.collectionItemId,
                    savedIsPrivate,
                  },
                  definition: collectionAudit.itemUpdated,
                  ownerUserId: item.ownerId,
                  reason: input.reason,
                  targetId: beforeId,
                });
              }
              if (afterId !== null) {
                const savedIsPrivate = savedPrivacyById.get(afterId) ?? false;
                await writeCollectionAudit(audit, tx, {
                  actor: input.actor,
                  actorUser: owner,
                  after: {
                    effectiveIsPrivate: item.isPrivate,
                    inheritedFromItemId: input.collectionItemId,
                    savedIsPrivate,
                  },
                  before: {
                    effectiveIsPrivate: savedIsPrivate,
                    inheritedFromItemId: null,
                    savedIsPrivate,
                  },
                  definition: collectionAudit.itemUpdated,
                  ownerUserId: item.ownerId,
                  reason: input.reason,
                  targetId: afterId,
                });
              }
            }
            await applyCollectionItemMetadata(
              tx,
              input.collectionItemId,
              input.metadata,
              input.ownership,
            );
            if (input.isPrivate !== undefined) {
              await applyItemVisibility(
                tx,
                {
                  actor: input.actor,
                  collectionItemId: input.collectionItemId,
                  isPrivate: input.isPrivate,
                  reason: input.reason,
                },
                owner,
              );
            }
            await touchCollection(tx, targetCollectionId);
            const after = {
              ...before,
              ...(item.fountainPenProductId != null || item.nibProductId != null
                ? await fountainPenItemAuditState(tx, input.collectionItemId)
                : {}),
              isPrivate: input.isPrivate ?? item.isPrivate,
              ...(item.penProductId != null
                ? {
                    installedPenActuations:
                      await installedPenActuationAuditState(
                        tx,
                        input.collectionItemId,
                      ),
                  }
                : {}),
              collectionId: targetCollectionId,
              description:
                input.description === undefined
                  ? item.description
                  : normalizeOptionalDescription(input.description),
              displayName: input.displayName?.trim() ?? item.displayName,
              installedButtonId:
                input.installedButton === undefined
                  ? item.installedButtonId
                  : (input.installedButton?.collectionItemId ?? null),
              installedInsertId:
                input.installedInsert === undefined
                  ? item.installedInsertId
                  : (input.installedInsert?.collectionItemId ?? null),
              installedPlateId:
                input.installedPlate === undefined
                  ? item.installedPlateId
                  : (input.installedPlate?.collectionItemId ?? null),
              magnetConfiguration: normalizedMagnetConfiguration,
              ...(input.installedPenPartCollectionItemIds !== undefined
                ? {
                    installedPenPartCollectionItemIds:
                      input.installedPenPartCollectionItemIds,
                    customizationConfirmedPartCollectionItemIds:
                      input.customizationConfirmedPartCollectionItemIds ?? [],
                  }
                : {}),
              installedRefillOfferingId:
                input.installedRefillOfferingId === undefined
                  ? item.installedRefillOfferingId
                  : input.installedRefillOfferingId,
              installedRefillProductId:
                input.installedRefillProductId === undefined
                  ? item.installedRefillProductId
                  : input.installedRefillProductId,
              materialAssignmentId: input.materialAssignmentId ?? null,
              ...(input.ownership ? { ownership: input.ownership } : {}),
              serialNumber:
                input.serialNumber === undefined
                  ? item.serialNumber
                  : normalizeOptionalText(input.serialNumber),
              ...selectedMaterial,
            };
            await writeCollectionAudit(audit, tx, {
              actor: input.actor,
              actorUser: owner,
              after,
              before: {
                ...before,
                ...(input.ownership
                  ? {
                      ownershipPeriods: ownershipBefore.map((period) => ({
                        id: period.id,
                        collectionItemId: period.collectionItemId,
                        effectiveStartDate: period.effectiveStartDate,
                        effectiveEndDate: period.effectiveEndDate,
                        entryReason: period.entryReason,
                        exitReason: period.exitReason,
                        startDateImputed: period.startDateImputed,
                        endedRecordedAt:
                          period.endedRecordedAt?.toISOString() ?? null,
                        startedRecordedAt:
                          period.startedRecordedAt.toISOString(),
                        updatedAt: period.updatedAt.toISOString(),
                      })),
                    }
                  : {}),
              },
              definition: collectionAudit.itemUpdated,
              ownerUserId: item.ownerId,
              reason: input.reason,
              targetId: input.collectionItemId,
            });
            if (item.collectionId !== targetCollectionId) {
              await writeCollectionAudit(audit, tx, {
                actor: input.actor,
                actorUser: owner,
                after: { collectionId: targetCollectionId },
                before: { collectionId: item.collectionId },
                definition: collectionAudit.itemMoved,
                ownerUserId: item.ownerId,
                reason: input.reason,
                targetId: input.collectionItemId,
              });
            }
          });
        },
        actorAttributes(input.actor.clerkId, {
          collectionItemId: input.collectionItemId,
          installedButtonId: input.installedButton?.collectionItemId,
          installedInsertId: input.installedInsert?.collectionItemId,
          installedPlateId: input.installedPlate?.collectionItemId,
          magnetConfigurationRecorded:
            input.magnetConfiguration === undefined
              ? undefined
              : input.magnetConfiguration !== null,
          materialAssignmentId: input.materialAssignmentId,
        }),
      );
    },
  };
  return service;
}

/**
 * Loads ownership context for a collection image target.
 *
 * @param db - Application database.
 * @param target - Collection or collection-item upload target to resolve.
 * @returns Collection ownership context, or `null` when the target is unavailable.
 * @rejects When the database query fails.
 */
async function collectionImageTargetContext(
  db: Pick<Database, "select">,
  target: UploadTarget,
): Promise<{
  /**
   * Owner database user identifier.
   */
  ownerUserId: number;
} | null> {
  if (target.type === "collection") {
    const [row] = await db
      .select({ ownerUserId: schema.userCollection.ownerId })
      .from(schema.userCollection)
      .where(eq(schema.userCollection.id, target.id))
      .limit(1);
    return row ?? null;
  }
  if (target.type === "collection_item") {
    const [row] = await db
      .select({ ownerUserId: schema.collectionItem.ownerId })
      .from(schema.collectionItem)
      .where(eq(schema.collectionItem.id, target.id))
      .limit(1);
    return row ?? null;
  }
  return null;
}

/**
 * Loads ownership context for a product image target.
 *
 * @param db - Application database.
 * @param target - Product upload target to resolve.
 * @returns Product ownership context, or `null` when the target is unavailable.
 * @rejects When the database query fails.
 */
async function productImageTargetContext(
  db: Pick<Database, "select">,
  target: UploadTarget,
) {
  if (target.type !== "product") return null;
  const [row] = await db
    .select({
      ownerClerkId: schema.product.ownerClerkId,
      ownerUserId: schema.user.id,
    })
    .from(schema.product)
    .leftJoin(schema.user, eq(schema.product.ownerClerkId, schema.user.clerkId))
    .where(eq(schema.product.id, target.id))
    .limit(1);
  return row ?? null;
}

/**
 * Loads a material image target for administrative auditing.
 *
 * @param db - Application database.
 * @param target - Material upload target to resolve.
 * @returns Material context, or `null` for other or missing targets.
 * @rejects When the database query fails.
 */
async function materialImageTargetContext(
  db: Pick<Database, "select">,
  target: UploadTarget,
) {
  if (target.type !== "material") return null;
  const [row] = await db
    .select({ materialId: schema.material.id })
    .from(schema.material)
    .where(eq(schema.material.id, target.id))
    .limit(1);
  return row ?? null;
}

/**
 * Loads audit-safe state for a collection image target.
 *
 * @param db - Application database.
 * @param target - Collection image target whose state is being audited.
 * @returns Audit-safe collection image state.
 * @rejects When the database query fails.
 */
async function collectionImageState(
  db: Pick<Database, "select">,
  target: UploadTarget,
): Promise<AuditJsonObject> {
  if (target.type === "collection") {
    const images = await db
      .select({
        id: schema.collectionImage.id,
        isCurrent: schema.collectionImage.isCurrent,
      })
      .from(schema.collectionImage)
      .where(eq(schema.collectionImage.collectionId, target.id));
    return {
      currentImageId: images.find(({ isCurrent }) => isCurrent)?.id ?? null,
      imageIds: images.map(({ id }) => id),
    };
  }
  if (target.type === "collection_item") {
    const images = await db
      .select({ id: schema.collectionItemImage.id })
      .from(schema.collectionItemImage)
      .where(eq(schema.collectionItemImage.collectionItemId, target.id));
    return { imageIds: images.map(({ id }) => id) };
  }
  if (target.type === "product") {
    const images = await db
      .select({ id: schema.productImage.id })
      .from(schema.productImage)
      .where(eq(schema.productImage.productId, target.id));
    return { imageIds: images.map(({ id }) => id) };
  }
  if (target.type === "material") {
    const images = await db
      .select({ id: schema.materialImage.id })
      .from(schema.materialImage)
      .where(eq(schema.materialImage.materialId, target.id));
    return { imageIds: images.map(({ id }) => id), materialScopes: images };
  }
  return {};
}

/**
 * Loads ownership and state for a collection-item image.
 *
 * @param db - Application database.
 * @param imageId - Image identifier.
 * @returns Collection-item image context, or `null` when unavailable.
 * @rejects When the database query fails.
 */
async function collectionItemImageContext(
  db: Pick<Database, "select">,
  imageId: number,
) {
  const [row] = await db
    .select({
      collectionItemId: schema.collectionItemImage.collectionItemId,
      ownerUserId: schema.collectionItem.ownerId,
    })
    .from(schema.collectionItemImage)
    .innerJoin(
      schema.collectionItem,
      eq(schema.collectionItemImage.collectionItemId, schema.collectionItem.id),
    )
    .where(eq(schema.collectionItemImage.id, imageId))
    .limit(1);
  return row ?? null;
}

/**
 * Loads material context for an image mutation.
 *
 * @param db - Application database.
 * @param imageId - Material-image identifier.
 * @returns Material image context, or `null` when unavailable.
 * @rejects When the database query fails.
 */
async function materialImageContext(
  db: Pick<Database, "select">,
  imageId: number,
) {
  const [row] = await db
    .select({
      materialId: schema.materialImage.materialId,
      materialSpecificId: schema.materialImage.materialSpecificId,
    })
    .from(schema.materialImage)
    .where(eq(schema.materialImage.id, imageId))
    .limit(1);
  return row ?? null;
}

/**
 * Loads ownership and state for a product image.
 *
 * @param db - Application database.
 * @param imageId - Image identifier.
 * @returns Product image context, or `null` when unavailable.
 * @rejects When the database query fails.
 */
async function productImageContext(
  db: Pick<Database, "select">,
  imageId: number,
) {
  const [row] = await db
    .select({
      ownerClerkId: schema.product.ownerClerkId,
      ownerUserId: schema.user.id,
      productId: schema.productImage.productId,
    })
    .from(schema.productImage)
    .innerJoin(
      schema.product,
      eq(schema.productImage.productId, schema.product.id),
    )
    .leftJoin(schema.user, eq(schema.product.ownerClerkId, schema.user.clerkId))
    .where(eq(schema.productImage.id, imageId))
    .limit(1);
  return row ?? null;
}

/**
 * Loads the maker owning a shared maker image.
 *
 * @param db - Application database.
 * @param imageId - Image identifier.
 * @returns Maker image context, or `null` when unavailable.
 * @rejects When the database query fails.
 */
async function makerImageContext(
  db: Pick<Database, "select">,
  imageId: number,
) {
  const [row] = await db
    .select({ makerId: schema.makerImage.makerId })
    .from(schema.makerImage)
    .where(eq(schema.makerImage.id, imageId))
    .limit(1);
  return row ?? null;
}

/**
 * Requires collection audit.
 *
 * @param users - User service.
 * @param audit - Audit service.
 * @param targetType - Target type.
 * @returns Configured audit dependencies, or `null` for non-collection targets.
 * @throws When collection auditing is only partially configured or unavailable.
 */
function requireCollectionAudit(
  users: UsersService | undefined,
  audit: AuditService | undefined,
  targetType: UploadTarget["type"],
) {
  if (
    targetType === "product" ||
    targetType === "material" ||
    targetType === "resource"
  )
    return null;
  if (!users || !audit) throw new Error("Collection audit is not configured.");
  return { audit, users };
}

/**
 * Requires product audit.
 *
 * @param users - User service.
 * @param audit - Audit service.
 * @returns Configured audit dependencies, or `null` when auditing is disabled.
 * @throws When product auditing is only partially configured.
 */
function requireProductAudit(
  users: UsersService | undefined,
  audit: AuditService | undefined,
) {
  if (!users && !audit) return null;
  if (!users || !audit) throw new Error("Product audit is not configured.");
  return { audit, users };
}

/**
 * Selects the product fields allowed in audit payloads.
 *
 * @param product - Product.
 * @returns Audit-safe product state.
 */
function productAuditState(product: CatalogProduct): AuditJsonObject {
  return {
    fountainPen: product.fountainPen ?? null,
    nib: product.nib ?? null,
    aliases: product.aliases,
    bearing: product.bearing,
    buttonDiameter: product.buttonDiameter,
    compatibleButtonId: product.compatibleButtonId,
    compatiblePens: product.compatiblePens,
    compatibleParts: product.compatibleParts,
    interchangeableParts: product.interchangeableParts ?? null,
    penPartRoles: product.penPartRoles ?? [],
    actuatedMechanismProductIds:
      product.actuatedMechanisms?.map(({ id }) => id) ?? [],
    actuatingPartProductIds: product.actuatingParts?.map(({ id }) => id) ?? [],
    description: product.description,
    diameter: product.diameter,
    finishOptions: product.finishOptions.map((option) => ({
      colorEffectId: option.colorEffect?.id ?? null,
      colorIds: option.colors.map(({ id }) => id),
      finishIds: option.finishes.map(({ id }) => id),
      id: option.id,
      patternId: option.pattern?.id ?? null,
    })),
    id: product.id,
    imageIds: product.images.map(({ id }) => id),
    includedInsertProductId: product.includedInsert?.id ?? null,
    includedPlateProductId: product.includedPlate?.id ?? null,
    isPrivate: product.isPrivate,
    length: product.length,
    makerId: product.makerId,
    productLinks: product.productLinks.map(({ id, isValid, position }) => ({
      id,
      isValid,
      position,
    })),
    mechanismId: product.mechanismId ?? null,
    magnetConfiguration: product.magnetConfiguration ?? null,
    magnetLayout: product.magnetLayout,
    materialAssignments: product.materials.map(
      ({ assignmentId, materials, weight }) => ({
        assignmentId,
        materials: materials.map(({ id, specific }) => ({
          materialId: id,
          materialSpecificId: specific?.id ?? null,
        })),
        weight,
      }),
    ),
    name: product.name,
    productTypeId: product.productTypeId,
    productTypeSlug: product.productTypeSlug,
    refillCompatibility: product.refillCompatibility,
    refillModel: product.refillModel,
    refillOfferings: product.refillOfferings,
    slug: product.slug,
    spinDiameter: product.spinDiameter,
    thickness: product.thickness,
    thicknessWithButton: product.thicknessWithButton,
    weight: product.weight,
    width: product.width,
    usesInserts: product.usesInserts,
  };
}

/**
 * Raises the shared hidden-product error.
 *
 * @returns Never returns.
 * @throws The shared hidden-product error.
 */
function failProductLoad(): never {
  throw new Error("Failed to load product audit state.");
}

/**
 * Validates and normalizes one reusable slider magnet preset write.
 *
 * @param input - Candidate name, layout, and configuration.
 * @returns Values safe to persist.
 * @throws When the name or configuration is invalid for the layout.
 */
function sliderMagnetPresetValues(input: {
  /** Candidate snapshot. */
  configuration: SliderMagnetConfiguration;
  /** Candidate layout. */
  magnetLayout: SliderMagnetLayout;
  /** Candidate display name. */
  name: string;
}) {
  const name = input.name.normalize("NFKC").trim().replace(/\s+/g, " ");
  if (!name || name.length > 100)
    throw new Error("Slider magnet preset name is invalid.");
  if (
    !sliderMagnetConfigurationIsValid(input.configuration, input.magnetLayout)
  )
    throw new Error("Slider magnet configuration does not match its layout.");
  return {
    configuration: input.configuration,
    magnetLayout: input.magnetLayout,
    name,
    normalizedName: normalizeCatalogSearch(name),
  };
}

/**
 * Validates and normalizes collection values.
 *
 * @param input - Raw collection name, summary, description, and visibility.
 * @returns Trimmed collection values and a normalized name.
 * @throws When the name, summary, or description violates collection constraints.
 */
function validatedCollectionValues(input: CollectionWriteInput) {
  const name = input.name.trim();
  const nameLength = [...name].length;
  if (nameLength < 2 || nameLength > 80) {
    throw new CollectionRuleError(
      "invalid",
      "Collection name must be between 2 and 80 characters.",
    );
  }
  const normalizedName = normalizeCollectionName(name);
  if (!normalizedName)
    throw new CollectionRuleError("invalid", "Collection name is invalid.");
  const description = input.description?.trim() || null;
  if (description && [...description].length > 5000) {
    throw new CollectionRuleError(
      "invalid",
      "Collection description must be 5,000 characters or fewer.",
    );
  }
  const summary = input.summary?.trim() || null;
  if (summary && [...summary].length > 200) {
    throw new CollectionRuleError(
      "invalid",
      "Collection summary must be 200 characters or fewer.",
    );
  }
  return { description, name, normalizedName, summary };
}

/**
 * Creates a user collection within the caller transaction.
 *
 * @param tx - Caller-owned database transaction.
 * @param ownerId - Owner identifier.
 * @param input - Validated collection fields to insert.
 * @returns Identifier of the created collection.
 * @rejects When collection values are invalid or insertion fails.
 */
async function insertCollection(
  tx: CatalogTransaction,
  ownerId: number,
  input: CollectionWriteInput,
) {
  const [collection] = await tx
    .insert(schema.userCollection)
    .values({
      ...validatedCollectionValues(input),
      isPrivate: input.isPrivate,
      ownerId,
    })
    .returning({ id: schema.userCollection.id })
    .catch(mapCollectionConstraint);
  if (!collection) throw new Error("Failed to create collection.");
  return collection.id;
}

/**
 * Returns a validated effective date or an explicitly imputed fallback.
 *
 * @param value - Candidate calendar date, or `null` when unknown.
 * @param fallback - Recorded timestamp used for an unknown date.
 * @returns Normalized date and whether it was imputed.
 * @throws When the candidate is not a real calendar date.
 */
function effectiveOwnershipDate(value: string | null, fallback: Date) {
  if (value === null) {
    return {
      date: fallback.toISOString().slice(0, 10),
      imputed: true,
    };
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(parsed.valueOf()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new CollectionRuleError(
      "invalid",
      "Ownership effective date is invalid.",
    );
  }
  return { date: value, imputed: false };
}

/**
 * Rejects overlapping effective ranges for one physical item.
 *
 * @param tx - Caller-owned database transaction.
 * @param collectionItemId - Physical collection-item identifier.
 * @param range - Candidate effective range.
 * @param excludedPeriodId - Period being corrected, or `null` for a new range.
 * @returns Completion after the range is validated.
 * @rejects When the candidate overlaps another ownership period.
 */
async function validateOwnershipPeriodRange(
  tx: CatalogTransaction,
  collectionItemId: number,
  range: {
    /** Inclusive acquisition date. */
    start: string;
    /** Departure date, or `null` for the active period. */
    end: string | null;
  },
  excludedPeriodId: number | null,
) {
  const periods = await tx
    .select({
      effectiveEndDate: schema.collectionItemOwnershipPeriod.effectiveEndDate,
      effectiveStartDate:
        schema.collectionItemOwnershipPeriod.effectiveStartDate,
      id: schema.collectionItemOwnershipPeriod.id,
    })
    .from(schema.collectionItemOwnershipPeriod)
    .where(
      eq(
        schema.collectionItemOwnershipPeriod.collectionItemId,
        collectionItemId,
      ),
    );
  const overlaps = periods.some(
    (period) =>
      period.id !== excludedPeriodId &&
      (range.end === null || period.effectiveStartDate < range.end) &&
      (period.effectiveEndDate === null ||
        range.start < period.effectiveEndDate),
  );
  if (overlaps)
    throw new CollectionRuleError(
      "conflict",
      "Ownership periods cannot overlap.",
    );
}

/**
 * Opens the first ownership period inside the caller's item transaction.
 *
 * @param tx - Caller-owned database transaction.
 * @param collectionItemId - Physical collection-item identifier.
 * @param input - Effective acquisition date and reason.
 * @returns Completion after the period and legacy fields are persisted.
 * @rejects When validation or persistence fails.
 */
async function createInitialOwnershipPeriod(
  tx: CatalogTransaction,
  collectionItemId: number,
  input: CollectionItemOwnershipStart = {
    effectiveStartDate: null,
    entryReason: "unknown",
  },
) {
  const recordedAt = new Date();
  const start = effectiveOwnershipDate(input.effectiveStartDate, recordedAt);
  await tx.insert(schema.collectionItemOwnershipPeriod).values({
    collectionItemId,
    effectiveStartDate: start.date,
    entryReason: input.entryReason,
    startDateImputed: start.imputed,
    startedRecordedAt: recordedAt,
    updatedAt: recordedAt,
  });
  await tx
    .update(schema.collectionItem)
    .set({
      owned: true,
      purchasedAt: start.imputed
        ? null
        : new Date(`${start.date}T00:00:00.000Z`),
      soldAt: null,
    })
    .where(eq(schema.collectionItem.id, collectionItemId));
}

/**
 * Applies a correction, departure, or reacquisition inside an item transaction.
 *
 * @param tx - Caller-owned database transaction.
 * @param collectionItemId - Physical collection-item identifier.
 * @param input - Lifecycle write to apply.
 * @param allowReopen - Allows explicit final-Sold removal to reopen the latest period.
 * @returns Completion after the lifecycle and legacy fields are synchronized.
 * @rejects When authorization-independent lifecycle validation or persistence fails.
 */
async function applyOwnershipWrite(
  tx: CatalogTransaction,
  collectionItemId: number,
  input: CollectionItemOwnershipWrite,
  allowReopen = false,
) {
  const recordedAt = new Date();
  if ((input.effectiveEndDate === null) !== (input.exitReason === null)) {
    throw new CollectionRuleError(
      "invalid",
      "Ownership departure date and reason are both required.",
    );
  }
  if (input.periodId === null) {
    const [open] = await tx
      .select({ id: schema.collectionItemOwnershipPeriod.id })
      .from(schema.collectionItemOwnershipPeriod)
      .where(
        and(
          eq(
            schema.collectionItemOwnershipPeriod.collectionItemId,
            collectionItemId,
          ),
          isNull(schema.collectionItemOwnershipPeriod.effectiveEndDate),
        ),
      )
      .limit(1);
    if (open)
      throw new CollectionRuleError(
        "conflict",
        "Collection item is already owned.",
      );
    if (input.effectiveEndDate !== null) {
      throw new CollectionRuleError(
        "invalid",
        "A reacquisition period must be open.",
      );
    }
    const start = effectiveOwnershipDate(input.effectiveStartDate, recordedAt);
    await validateOwnershipPeriodRange(
      tx,
      collectionItemId,
      { end: null, start: start.date },
      null,
    );
    await createInitialOwnershipPeriod(tx, collectionItemId, input);
    return;
  }

  const [period] = await tx
    .select({
      effectiveEndDate: schema.collectionItemOwnershipPeriod.effectiveEndDate,
      startedRecordedAt: schema.collectionItemOwnershipPeriod.startedRecordedAt,
    })
    .from(schema.collectionItemOwnershipPeriod)
    .where(
      and(
        eq(schema.collectionItemOwnershipPeriod.id, input.periodId),
        eq(
          schema.collectionItemOwnershipPeriod.collectionItemId,
          collectionItemId,
        ),
      ),
    )
    .limit(1);
  if (!period)
    throw new CollectionRuleError(
      "not_found",
      "Ownership period does not exist.",
    );
  if (
    !allowReopen &&
    period.effectiveEndDate !== null &&
    input.effectiveEndDate === null
  ) {
    throw new CollectionRuleError(
      "invalid",
      "Reacquisition requires a new ownership period.",
    );
  }
  const start = effectiveOwnershipDate(
    input.effectiveStartDate,
    period.startedRecordedAt,
  );
  const end =
    input.effectiveEndDate === null
      ? null
      : effectiveOwnershipDate(input.effectiveEndDate, recordedAt).date;
  if (end !== null && end < start.date) {
    throw new CollectionRuleError(
      "invalid",
      "Ownership departure cannot precede acquisition.",
    );
  }
  await validateOwnershipPeriodRange(
    tx,
    collectionItemId,
    { end, start: start.date },
    input.periodId,
  );
  await tx
    .update(schema.collectionItemOwnershipPeriod)
    .set({
      effectiveEndDate: end,
      effectiveStartDate: start.date,
      endedRecordedAt:
        end === null
          ? null
          : period.effectiveEndDate === null
            ? recordedAt
            : undefined,
      entryReason: input.entryReason,
      exitReason: input.exitReason,
      priceSoldMinor: input.exitReason === "sale" ? undefined : null,
      priceSoldCurrencyCode: input.exitReason === "sale" ? undefined : null,
      startDateImputed: start.imputed,
      updatedAt: recordedAt,
    })
    .where(eq(schema.collectionItemOwnershipPeriod.id, input.periodId));

  const [latest] = await tx
    .select({
      effectiveEndDate: schema.collectionItemOwnershipPeriod.effectiveEndDate,
      effectiveStartDate:
        schema.collectionItemOwnershipPeriod.effectiveStartDate,
      startDateImputed: schema.collectionItemOwnershipPeriod.startDateImputed,
    })
    .from(schema.collectionItemOwnershipPeriod)
    .where(
      eq(
        schema.collectionItemOwnershipPeriod.collectionItemId,
        collectionItemId,
      ),
    )
    .orderBy(
      desc(schema.collectionItemOwnershipPeriod.effectiveStartDate),
      desc(schema.collectionItemOwnershipPeriod.startedRecordedAt),
    )
    .limit(1);
  const open = latest?.effectiveEndDate === null ? latest : undefined;
  if (!open)
    await tx
      .update(schema.collectionDetailFountainPen)
      .set({
        nibMode: "none",
        defaultNibWidthId: null,
        installedNibCollectionItemId: null,
        customizedNib: false,
        updatedAt: recordedAt,
      })
      .where(
        or(
          eq(schema.collectionDetailFountainPen.id, collectionItemId),
          eq(
            schema.collectionDetailFountainPen.installedNibCollectionItemId,
            collectionItemId,
          ),
        ),
      );
  await tx
    .update(schema.collectionItem)
    .set({
      owned: Boolean(open),
      purchasedAt: open?.startDateImputed
        ? null
        : open
          ? new Date(`${open.effectiveStartDate}T00:00:00.000Z`)
          : undefined,
      soldAt:
        open || !latest?.effectiveEndDate
          ? null
          : new Date(`${latest.effectiveEndDate}T00:00:00.000Z`),
      updatedAt: recordedAt,
    })
    .where(eq(schema.collectionItem.id, collectionItemId));
}

/**
 * Saves owner metadata and synchronizes status, lifecycle, and ownership-period prices atomically.
 * @param tx - Caller-owned item transaction after authorization and item locking.
 * @param collectionItemId - Physical item whose assignments are being changed.
 * @param metadata - Replacement metadata, or undefined to preserve it.
 * @param ownership - Lifecycle write already applied in this transaction.
 * @returns Completion after assignments and current lifecycle agree.
 * @rejects When status validation, sale dates, ranges, or persistence fails.
 */
async function applyCollectionItemMetadata(
  tx: CatalogTransaction,
  collectionItemId: number,
  metadata?: CollectionItemMetadataWrite,
  ownership?: CollectionItemOwnershipWrite,
) {
  if (metadata === undefined && ownership === undefined) return;
  const saved = await tx
    .select()
    .from(schema.collectionItemStatus)
    .where(eq(schema.collectionItemStatus.collectionItemId, collectionItemId));
  const [pricePeriodBefore] = await tx
    .select()
    .from(schema.collectionItemOwnershipPeriod)
    .where(
      and(
        eq(
          schema.collectionItemOwnershipPeriod.collectionItemId,
          collectionItemId,
        ),
        ownership?.periodId != null
          ? eq(schema.collectionItemOwnershipPeriod.id, ownership.periodId)
          : undefined,
      ),
    )
    .orderBy(
      desc(schema.collectionItemOwnershipPeriod.effectiveStartDate),
      desc(schema.collectionItemOwnershipPeriod.startedRecordedAt),
      desc(schema.collectionItemOwnershipPeriod.id),
    )
    .limit(1);
  if (ownership) await applyOwnershipWrite(tx, collectionItemId, ownership);
  const statuses: CollectionItemStatusState = metadata
    ? {
        public: [...new Set(metadata.statuses.public)],
        private: [...new Set(metadata.statuses.private)],
      }
    : {
        public: saved.filter((row) => row.isPublic).map((row) => row.status),
        private: saved.filter((row) => !row.isPublic).map((row) => row.status),
      };
  if (
    [...statuses.public, ...statuses.private].some(
      (status) => !schema.collectionItemStatuses.includes(status),
    )
  ) {
    throw new CollectionRuleError("invalid", "Invalid collection item status.");
  }
  const [latest] = await tx
    .select()
    .from(schema.collectionItemOwnershipPeriod)
    .where(
      eq(
        schema.collectionItemOwnershipPeriod.collectionItemId,
        collectionItemId,
      ),
    )
    .orderBy(
      desc(schema.collectionItemOwnershipPeriod.effectiveStartDate),
      desc(schema.collectionItemOwnershipPeriod.startedRecordedAt),
      desc(schema.collectionItemOwnershipPeriod.id),
    )
    .limit(1);
  if (
    ownership?.periodId != null &&
    ownership.periodId !== latest?.id &&
    metadata === undefined
  )
    return;
  const currentOwnership =
    ownership?.periodId === null || ownership?.periodId === latest?.id
      ? ownership
      : undefined;
  if (
    currentOwnership?.periodId === null ||
    (currentOwnership?.exitReason != null &&
      currentOwnership.exitReason !== "sale")
  ) {
    statuses.public = statuses.public.filter((status) => status !== "sold");
    statuses.private = statuses.private.filter((status) => status !== "sold");
  } else if (
    !saved.some((row) => row.status === "sold") &&
    currentOwnership?.exitReason === "sale" &&
    !statuses.public.includes("sold") &&
    !statuses.private.includes("sold")
  ) {
    statuses.private.push("sold");
  }
  const sold =
    statuses.public.includes("sold") || statuses.private.includes("sold");
  if (sold && latest?.exitReason !== "sale") {
    if (!metadata?.saleDate || !latest || latest.effectiveEndDate !== null)
      throw new CollectionRuleError(
        "invalid",
        "An explicit sale date and open ownership period are required.",
      );
    await applyOwnershipWrite(tx, collectionItemId, {
      periodId: latest.id,
      effectiveStartDate: latest.startDateImputed
        ? null
        : latest.effectiveStartDate,
      effectiveEndDate: metadata.saleDate,
      entryReason: latest.entryReason,
      exitReason: "sale",
    });
  } else if (!sold && metadata !== undefined && latest?.exitReason === "sale") {
    await applyOwnershipWrite(
      tx,
      collectionItemId,
      {
        periodId: latest.id,
        effectiveStartDate: latest.startDateImputed
          ? null
          : latest.effectiveStartDate,
        effectiveEndDate: null,
        entryReason: latest.entryReason,
        exitReason: null,
      },
      true,
    );
  }
  const rows = [
    ...statuses.public.map((status) => ({
      collectionItemId,
      status,
      isPublic: true,
    })),
    ...statuses.private.map((status) => ({
      collectionItemId,
      status,
      isPublic: false,
    })),
  ];
  for (const row of saved) {
    if (
      !rows.some(
        (next) => next.status === row.status && next.isPublic === row.isPublic,
      )
    ) {
      await tx
        .delete(schema.collectionItemStatus)
        .where(
          and(
            eq(schema.collectionItemStatus.collectionItemId, collectionItemId),
            eq(schema.collectionItemStatus.status, row.status),
            eq(schema.collectionItemStatus.isPublic, row.isPublic),
          ),
        );
    }
  }
  if (rows.length)
    await tx
      .insert(schema.collectionItemStatus)
      .values(rows)
      .onConflictDoNothing();
  if (metadata !== undefined)
    await applyCollectionItemPrices(
      tx,
      collectionItemId,
      metadata,
      ownership?.periodId ?? undefined,
      ownership?.periodId === null
        ? false
        : pricePeriodBefore?.exitReason === "sale",
    );
  if (metadata?.notes !== undefined)
    await applyCollectionItemNotes(tx, collectionItemId, metadata.notes);
}

/**
 * Replaces prices on the selected period after lifecycle synchronization.
 * @param tx - Owner-authorized item transaction.
 * @param collectionItemId - Physical item being saved.
 * @param metadata - Replacement owner metadata.
 * @param periodId - Selected historical period, or undefined for the latest period.
 * @param wasSale - Whether a sale transition is clearing previously valid sold money.
 * @returns Completion after paired amounts, currencies, and visibility are persisted.
 * @rejects When money is incomplete, negative, unsafe, unsupported, or attached to a non-sale.
 */
async function applyCollectionItemPrices(
  tx: CatalogTransaction,
  collectionItemId: number,
  metadata: CollectionItemMetadataWrite,
  periodId: number | undefined,
  wasSale: boolean,
) {
  for (const money of [metadata.pricePaid, metadata.priceSold]) {
    if (money === undefined) continue;
    if (money.amountMinor == null || !money.currencyCode)
      throw new CollectionRuleError(
        "invalid",
        "web.collectionItemMetadata.moneyPairError",
      );
    if (!Number.isSafeInteger(money.amountMinor) || money.amountMinor < 0)
      throw new CollectionRuleError(
        "invalid",
        "web.collectionItemMetadata.moneyAmountError",
      );
    if (!schema.currencyCodes.some((code) => code === money.currencyCode))
      throw new CollectionRuleError(
        "invalid",
        "web.collectionItemMetadata.moneyCurrencyError",
      );
  }
  if (metadata.pricePaid && typeof metadata.pricePaid.isPublic !== "boolean")
    throw new CollectionRuleError(
      "invalid",
      "web.collectionItemMetadata.moneyPairError",
    );
  const [period] = await tx
    .select()
    .from(schema.collectionItemOwnershipPeriod)
    .where(
      and(
        eq(
          schema.collectionItemOwnershipPeriod.collectionItemId,
          collectionItemId,
        ),
        periodId === undefined
          ? undefined
          : eq(schema.collectionItemOwnershipPeriod.id, periodId),
      ),
    )
    .orderBy(
      desc(schema.collectionItemOwnershipPeriod.effectiveStartDate),
      desc(schema.collectionItemOwnershipPeriod.startedRecordedAt),
      desc(schema.collectionItemOwnershipPeriod.id),
    )
    .limit(1);
  if (!period)
    throw new CollectionRuleError(
      "not_found",
      "Ownership period does not exist.",
    );
  if (metadata.priceSold && period.exitReason !== "sale" && !wasSale)
    throw new CollectionRuleError(
      "invalid",
      "web.collectionItemMetadata.soldPriceError",
    );
  await tx
    .update(schema.collectionItemOwnershipPeriod)
    .set({
      pricePaidMinor: metadata.pricePaid?.amountMinor ?? null,
      pricePaidCurrencyCode:
        schema.currencyCodes.find(
          (code) => code === metadata.pricePaid?.currencyCode,
        ) ?? null,
      pricePaidIsPublic: metadata.pricePaid?.isPublic ?? false,
      priceSoldMinor:
        period.exitReason === "sale"
          ? (metadata.priceSold?.amountMinor ?? null)
          : null,
      priceSoldCurrencyCode:
        period.exitReason === "sale"
          ? (schema.currencyCodes.find(
              (code) => code === metadata.priceSold?.currencyCode,
            ) ?? null)
          : null,
      updatedAt: new Date(),
    })
    .where(eq(schema.collectionItemOwnershipPeriod.id, period.id));
}

/**
 * Replaces owner notes with canonical per-scope order inside the item transaction.
 * @param tx - Owner-authorized transaction holding the collection-item lock.
 * @param collectionItemId - Physical item whose notes are being replaced.
 * @param input - Complete replacement note list with independently requested scope positions.
 * @returns Completion after normalized names, visibility moves, order, and deletions are persisted.
 * @rejects With localized field errors for invalid notes; database failures omit private query parameters.
 */
async function applyCollectionItemNotes(
  tx: CatalogTransaction,
  collectionItemId: number,
  input: CollectionItemNoteWrite[],
) {
  const saved = await tx
    .select()
    .from(schema.collectionItemNote)
    .where(eq(schema.collectionItemNote.collectionItemId, collectionItemId));
  const savedById = new Map(saved.map((note) => [note.id, note]));
  const ids = new Set<string>();
  const names = new Set<string>();
  const notes = input.map((note) => {
    if (typeof note.name !== "string")
      throw new CollectionRuleError(
        "invalid",
        "web.collectionItemMetadata.noteNameError",
      );
    if (typeof note.content !== "string")
      throw new CollectionRuleError(
        "invalid",
        "web.collectionItemMetadata.noteContentError",
      );
    const name = note.name.trim();
    const content = note.content.trim();
    if ([...name].length < 1 || [...name].length > 100)
      throw new CollectionRuleError(
        "invalid",
        "web.collectionItemMetadata.noteNameError",
      );
    if ([...content].length < 5 || [...content].length > 2000)
      throw new CollectionRuleError(
        "invalid",
        "web.collectionItemMetadata.noteContentError",
      );
    if (!Number.isSafeInteger(note.position) || note.position < 0)
      throw new CollectionRuleError(
        "invalid",
        "web.collectionItemMetadata.notePositionError",
      );
    if (
      typeof note.isPublic !== "boolean" ||
      (note.id !== undefined && typeof note.id !== "string")
    )
      throw new CollectionRuleError(
        "invalid",
        "web.collectionItemMetadata.saveError",
      );
    const id = note.id === undefined ? crypto.randomUUID() : note.id.trim();
    if (!id || id.length > 100 || ids.has(id))
      throw new CollectionRuleError(
        "invalid",
        "web.collectionItemMetadata.saveError",
      );
    ids.add(id);
    const normalizedName = normalizeCollectionName(name);
    if (names.has(normalizedName))
      throw new CollectionRuleError(
        "conflict",
        "web.collectionItemMetadata.duplicateNoteNameError",
      );
    names.add(normalizedName);
    return {
      id,
      collectionItemId,
      name,
      normalizedName,
      content,
      isPublic: note.isPublic,
      position: note.position,
    };
  });
  for (const isPublic of [true, false]) {
    const group = notes
      .filter((note) => note.isPublic === isPublic)
      .sort((a, b) => a.position - b.position);
    group.forEach((note, position) => {
      note.position = position;
    });
  }
  try {
    await tx.delete(schema.collectionItemNote).where(
      and(
        eq(schema.collectionItemNote.collectionItemId, collectionItemId),
        notes.length
          ? notInArray(
              schema.collectionItemNote.id,
              notes.map((note) => note.id),
            )
          : undefined,
      ),
    );
    for (const note of notes) {
      const previous = savedById.get(note.id);
      if (previous && previous.normalizedName !== note.normalizedName) {
        await tx
          .update(schema.collectionItemNote)
          .set({ normalizedName: `note:${note.id}:pending` })
          .where(
            and(
              eq(schema.collectionItemNote.collectionItemId, collectionItemId),
              eq(schema.collectionItemNote.id, note.id),
            ),
          );
      }
    }
    for (const note of notes) {
      const previous = savedById.get(note.id);
      if (!previous) await tx.insert(schema.collectionItemNote).values(note);
      else if (
        previous.normalizedName !== note.normalizedName ||
        previous.name !== note.name ||
        previous.content !== note.content ||
        previous.isPublic !== note.isPublic ||
        previous.position !== note.position
      ) {
        await tx
          .update(schema.collectionItemNote)
          .set({
            name: note.name,
            normalizedName: note.normalizedName,
            content: note.content,
            isPublic: note.isPublic,
            position: note.position,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(schema.collectionItemNote.collectionItemId, collectionItemId),
              eq(schema.collectionItemNote.id, note.id),
            ),
          );
      }
    }
  } catch {
    // Query errors may contain Markdown parameters; keep private bodies out of operation logs.
    throw new Error("web.collectionItemMetadata.saveError");
  }
}

/**
 * Resolves collection for write.
 *
 * @param tx - Caller-owned database transaction.
 * @param input - Existing or new collection choice and owner identifier.
 * @returns Existing collection identifier or one created in the transaction.
 * @rejects When choices conflict, a selection is inaccessible, a default is ambiguous, a profile is incomplete, or persistence fails.
 */
async function resolveCollectionForWrite(
  tx: CatalogTransaction,
  input: {
    /**
     * Collection identifier.
     */
    collectionId: number | null;
    /**
     * New collection.
     */
    newCollection: CollectionWriteInput | null;
    /**
     * Owner identifier.
     */
    ownerId: number;
  },
) {
  if (input.collectionId !== null && input.newCollection !== null) {
    throw new CollectionRuleError(
      "invalid",
      "Choose an existing or new collection, not both.",
    );
  }
  if (input.newCollection !== null) {
    return {
      created: input.newCollection,
      id: await insertCollection(tx, input.ownerId, input.newCollection),
    };
  }
  if (input.collectionId !== null) {
    const [collection] = await tx
      .select({ id: schema.userCollection.id })
      .from(schema.userCollection)
      .where(
        and(
          eq(schema.userCollection.id, input.collectionId),
          eq(schema.userCollection.ownerId, input.ownerId),
        ),
      )
      .limit(1);
    if (!collection)
      throw new CollectionRuleError("not_found", "Collection does not exist.");
    return { created: null, id: collection.id };
  }

  const collections = await tx
    .select({ id: schema.userCollection.id })
    .from(schema.userCollection)
    .where(eq(schema.userCollection.ownerId, input.ownerId))
    .limit(2);
  if (collections.length > 1)
    throw new CollectionRuleError("invalid", "Choose a collection.");
  const existingCollection = collections[0];
  if (existingCollection) return { created: null, id: existingCollection.id };

  const [owner] = await tx
    .select({ username: schema.user.username })
    .from(schema.user)
    .where(eq(schema.user.id, input.ownerId))
    .limit(1);
  if (!owner?.username) {
    throw new Error("User profile sync is incomplete. Please retry.");
  }
  const created = {
    description: null,
    isPrivate: true,
    name: `${owner.username}'s Collection`,
  };
  return {
    created,
    id: await insertCollection(tx, input.ownerId, created),
  };
}

/**
 * Updates a collection modification timestamp.
 *
 * @param tx - Caller-owned database transaction.
 * @param collectionId - Collection identifier.
 * @rejects When the database update fails.
 */
async function touchCollection(tx: CatalogTransaction, collectionId: number) {
  await tx
    .update(schema.userCollection)
    .set({ updatedAt: new Date() })
    .where(eq(schema.userCollection.id, collectionId));
}

/**
 * Builds the effective privacy expression for an owned collection item.
 *
 * Installed components inherit their parent assembly's privacy unless staff
 * forced the component private. The surrounding query must join the owning
 * user so staff moderation can be distinguished from the owner's saved
 * preference.
 *
 * @returns SQL expression resolving the item's effective private state.
 */
function effectiveCollectionItemIsPrivate() {
  return sql<boolean>`case
    when ${schema.collectionItem.isPrivate} = true
      and ${schema.collectionItem.privatedByClerkId} is not null
      and ${schema.collectionItem.privatedByClerkId} <> ${schema.user.clerkId}
      then true
    else coalesce(
      (select parent.is_private
         from collection_detail_spinner assembly
         inner join collection_item parent on parent.id = assembly.id
        where assembly.installed_button_id = ${schema.collectionItem.id}),
      (select parent.is_private
         from collection_detail_slider assembly
         inner join collection_item parent on parent.id = assembly.id
        where assembly.installed_plate_id = ${schema.collectionItem.id}),
      (select parent.is_private
         from collection_detail_slider assembly
         inner join collection_item parent on parent.id = assembly.id
        where assembly.installed_insert_id = ${schema.collectionItem.id}),
      (select parent.is_private
         from collection_item_installed_pen_part installation
         inner join collection_item parent on parent.id = installation.pen_collection_item_id
        where installation.part_collection_item_id = ${schema.collectionItem.id}),
      (select parent.is_private from collection_detail_fountain_pen pen
         inner join collection_item parent on parent.id = pen.id
         where pen.installed_nib_collection_item_id = ${schema.collectionItem.id}),
      ${schema.collectionItem.isPrivate}
    )
  end`;
}

/**
 * Restricts joined items to public approved records, with a narrow Sold exception for Trends.
 * @param includeDepartedSold - Allows latest sale departures only for non-linked Trends entries.
 *
 * @returns Visibility predicate requiring owner, collection, subtype, and product joins.
 */
function publicCollectionItemCondition(includeDepartedSold = false) {
  const current = and(
    eq(schema.collectionItem.owned, true),
    isNull(schema.collectionItem.soldAt),
  );
  const latestSale = sql<boolean>`(select period.exit_reason = 'sale'
    from collection_item_ownership_period period
    where period.collection_item_id = ${schema.collectionItem.id}
    order by period.effective_start_date desc, period.id desc limit 1)`;
  return sql<boolean>`${and(
    includeDepartedSold ? or(current, latestSale) : current,
    eq(schema.collectionItem.approvalStatus, "approved"),
    eq(schema.userCollection.isPrivate, false),
    eq(effectiveCollectionItemIsPrivate(), false),
    eq(schema.product.approvalStatus, "approved"),
    eq(schema.product.isPrivate, false),
    sql`fountain_pen_nib_publicly_available(${schema.collectionItem.id})`,
  )}`;
}

/**
 * Lists collections visible to the requested viewer.
 *
 * @param db - Application database.
 * @param options - Collection identity, owner, privacy, and viewer filters.
 * @returns Collections visible to the viewer.
 * @rejects When the database query fails.
 */
async function queryCollections(
  db: Database,
  options: {
    /**
     * Collection identifier.
     */
    collectionId?: number;
    /**
     * Include private.
     */
    includePrivate?: boolean;
    /**
     * Owner database user identifier.
     */
    ownerUserId?: number;
    /**
     * Public only.
     */
    publicOnly?: boolean;
    /**
     * Viewer Clerk user identifier.
     */
    viewerClerkId?: string;
    /**
     * Viewer can manage.
     */
    viewerCanManage?: boolean;
  } = {},
): Promise<UserCollectionSummary[]> {
  const conditions = [];
  if (options.collectionId !== undefined) {
    conditions.push(eq(schema.userCollection.id, options.collectionId));
  }
  if (options.ownerUserId !== undefined) {
    conditions.push(eq(schema.userCollection.ownerId, options.ownerUserId));
  }
  if (options.publicOnly) {
    conditions.push(eq(schema.userCollection.isPrivate, false));
  } else if (!options.includePrivate) {
    conditions.push(
      options.viewerClerkId
        ? sql`(${schema.userCollection.isPrivate} = false or ${schema.user.clerkId} = ${options.viewerClerkId})`
        : eq(schema.userCollection.isPrivate, false),
    );
  }
  const rows = await db
    .select({
      createdAt: schema.userCollection.createdAt,
      description: schema.userCollection.description,
      id: schema.userCollection.id,
      isPrivate: schema.userCollection.isPrivate,
      name: schema.userCollection.name,
      ownerClerkId: schema.user.clerkId,
      ownerUserId: schema.userCollection.ownerId,
      privatedByClerkId: schema.userCollection.privatedByClerkId,
      summary: schema.userCollection.summary,
      updatedAt: schema.userCollection.updatedAt,
    })
    .from(schema.userCollection)
    .innerJoin(schema.user, eq(schema.userCollection.ownerId, schema.user.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(schema.userCollection.updatedAt));
  const visibleRows = rows.filter(
    ({ isPrivate, ownerUserId }) =>
      (!options.publicOnly || !isPrivate) &&
      (options.ownerUserId === undefined ||
        ownerUserId === options.ownerUserId),
  );
  if (!visibleRows.length) return [];
  const collectionIds = visibleRows.map(({ id }) => id);
  const unrestrictedCollectionIds = options.publicOnly
    ? []
    : visibleRows
        .filter(
          (row) =>
            options.includePrivate ||
            row.ownerClerkId === options.viewerClerkId,
        )
        .map(({ id }) => id);
  const effectiveItemIsPrivate = effectiveCollectionItemIsPrivate();
  const [counts, covers] = await Promise.all([
    db
      .select({
        collectionId: schema.collectionItem.collectionId,
        itemCount: count(schema.collectionItem.id),
      })
      .from(schema.collectionItem)
      .innerJoin(schema.user, eq(schema.collectionItem.ownerId, schema.user.id))
      .where(
        and(
          inArray(schema.collectionItem.collectionId, collectionIds),
          eq(schema.collectionItem.owned, true),
          or(
            and(
              sql`${effectiveItemIsPrivate} = false`,
              eq(schema.collectionItem.approvalStatus, "approved"),
            ),
            unrestrictedCollectionIds.length
              ? inArray(
                  schema.collectionItem.collectionId,
                  unrestrictedCollectionIds,
                )
              : undefined,
          ),
        ),
      )
      .groupBy(schema.collectionItem.collectionId),
    db
      .select()
      .from(schema.collectionImage)
      .where(inArray(schema.collectionImage.collectionId, collectionIds))
      .orderBy(desc(schema.collectionImage.position)),
  ]);
  const countByCollection = new Map(
    counts.map(({ collectionId, itemCount }) => [
      collectionId,
      Number(itemCount),
    ]),
  );
  const coverByCollection = new Map(
    covers
      .filter(({ isCurrent }) => isCurrent)
      .map((cover) => [
        cover.collectionId,
        {
          contentType: cover.contentType,
          createdAt: cover.createdAt,
          deletedAt: null,
          deletedByClerkId: null,
          deletedByRole: null,
          fileName: cover.fileName,
          id: cover.id,
          objectPath: cover.objectPath,
          position: cover.position,
          size: cover.size,
          url: cover.url,
        } satisfies CatalogImage,
      ]),
  );
  return visibleRows.map((row) => ({
    canAdminister: Boolean(options.viewerCanManage),
    canEdit: Boolean(
      options.viewerCanManage || options.viewerClerkId === row.ownerClerkId,
    ),
    coverImage: coverByCollection.get(row.id) ?? null,
    coverImages: covers
      .filter(({ collectionId }) => collectionId === row.id)
      .map((cover) => ({
        contentType: cover.contentType,
        createdAt: cover.createdAt,
        deletedAt: null,
        deletedByClerkId: null,
        deletedByRole: null,
        fileName: cover.fileName,
        id: cover.id,
        objectPath: cover.objectPath,
        position: cover.position,
        size: cover.size,
        url: cover.url,
      })),
    createdAt: row.createdAt,
    description: row.description,
    id: row.id,
    isAdminPrivate:
      row.isPrivate &&
      row.privatedByClerkId !== null &&
      row.privatedByClerkId !== row.ownerClerkId,
    isPrivate: row.isPrivate,
    isOwner: options.viewerClerkId === row.ownerClerkId,
    itemCount: countByCollection.get(row.id) ?? 0,
    name: row.name,
    ownerUserId: row.ownerUserId,
    summary: row.summary,
    updatedAt: row.updatedAt,
  }));
}

/**
 * Updates collection item snapshot.
 *
 * @param tx - Caller-owned database transaction.
 * @param input - Item identifier and replacement product snapshot.
 * @returns Canonical material components retained or selected for the item.
 * @rejects When validation or the database update fails.
 */
async function updateCollectionItemSnapshot(
  tx: CatalogTransaction,
  input: {
    /**
     * Collection item identifier.
     */
    collectionItemId: number;
    /**
     * Custom finish.
     */
    customFinish?: ProductWriteFinishOption | null;
    /**
     * Finish option identifier.
     */
    finishOptionId?: number | null;
    /**
     * Material identifier.
     */
    materialAssignmentId?: number | null;
    /** Independent material options selected for a fountain pen. */
    materialAssignmentIds?: number[];
    /**
     * Product identifier.
     */
    productId: number;
  },
) {
  let materials: MaterialSelection[];
  if (input.materialAssignmentIds !== undefined) {
    materials = await resolveIndependentProductMaterials(
      tx,
      input.productId,
      input.materialAssignmentIds,
    );
    await replaceCollectionItemMaterials(tx, input.collectionItemId, materials);
  } else if (input.materialAssignmentId === undefined) {
    materials = await tx
      .select({
        materialId: schema.collectionItemMaterial.materialId,
        materialSpecificId: schema.collectionItemMaterial.materialSpecificId,
      })
      .from(schema.collectionItemMaterial)
      .where(
        eq(
          schema.collectionItemMaterial.collectionItemId,
          input.collectionItemId,
        ),
      );
  } else {
    materials = await resolveProductMaterial(
      tx,
      input.productId,
      input.materialAssignmentId,
    );
    await replaceCollectionItemMaterials(tx, input.collectionItemId, materials);
  }

  // Both finish fields omitted means the caller left the finish alone.
  if (input.customFinish === undefined && input.finishOptionId === undefined)
    return { materials };
  await tx
    .delete(schema.finishOption)
    .where(eq(schema.finishOption.collectionItemId, input.collectionItemId));
  const customFinish = input.customFinish ?? null;
  const finishOptionId = input.finishOptionId ?? null;
  if (customFinish !== null || finishOptionId !== null) {
    await createCollectionFinishOption(tx, {
      collectionItemId: input.collectionItemId,
      customFinish,
      productFinishOptionId: finishOptionId,
      productId: input.productId,
    });
  }
  return { materials };
}

/**
 * Loads public products assigned to one material without hydrating unrelated products.
 *
 * @param db - Database used for product lookup.
 * @param materialId - Material whose products are returned.
 * @param materialSpecificId - Optional exact canonical child filter.
 * @returns Visible approved products assigned to the material.
 * @rejects When product identifiers or display data cannot be queried.
 */
async function queryPublicMaterialProducts(
  db: Database,
  materialId: number,
  materialSpecificId?: number,
) {
  const rows = await db
    .selectDistinct({ productId: schema.productMaterial.productId })
    .from(schema.productMaterial)
    .innerJoin(
      schema.productMaterialComponent,
      eq(
        schema.productMaterialComponent.productMaterialId,
        schema.productMaterial.id,
      ),
    )
    .where(
      and(
        eq(schema.productMaterialComponent.materialId, materialId),
        materialSpecificId === undefined
          ? undefined
          : eq(
              schema.productMaterialComponent.materialSpecificId,
              materialSpecificId,
            ),
      ),
    );
  return await queryProducts(
    db,
    undefined,
    undefined,
    undefined,
    rows.map(({ productId }) => productId),
  );
}

/**
 * Reassembles nullable stored dimension columns into one domain value.
 *
 * @param value - Stored decimal text.
 * @param unit - Stored dimension unit.
 * @returns A complete measurement, or `null` when both columns are absent.
 */
function dimensionMeasurement(
  value: string | null,
  unit: DimensionUnit | null,
): DimensionMeasurement | null {
  if (
    value === null ||
    value === undefined ||
    unit === null ||
    unit === undefined
  ) {
    return null;
  }
  return { unit, value };
}

/**
 * Reassembles nullable stored weight columns into one domain value.
 *
 * @param value - Stored decimal text.
 * @param unit - Stored weight unit.
 * @returns A complete measurement, or `null` when both columns are absent.
 */
function weightMeasurement(
  value: string | null,
  unit: WeightUnit | null,
): WeightMeasurement | null {
  if (
    value === null ||
    value === undefined ||
    unit === null ||
    unit === undefined
  ) {
    return null;
  }
  return { unit, value };
}

/**
 * Builds the condition for products a viewer may see: every product for
 * catalog managers, their own products, and approved public products.
 *
 * @param viewer - Optional viewer; anonymous viewers see approved public products.
 * @returns The SQL condition, or nothing for catalog managers.
 */
function productVisibleTo(viewer?: CatalogViewer) {
  if (hasPermission(viewer, "products.manage")) return;
  const isPublic = and(
    eq(schema.product.approvalStatus, "approved"),
    eq(schema.product.isPrivate, false),
  );
  return viewer?.clerkId
    ? or(isPublic, eq(schema.product.ownerClerkId, viewer.clerkId))
    : isPublic;
}

/**
 * Rejects a write that names a product the actor cannot see.
 *
 * @param db - Database or transaction to read from.
 * @param actor - Authenticated actor.
 * @param productIds - Product IDs to check; `null` and `undefined` are skipped.
 * @rejects With "Product does not exist." when any product is missing or hidden from the actor.
 */
async function assertVisibleProducts(
  db: Pick<Database, "select">,
  actor: CatalogViewer,
  productIds: readonly (number | null | undefined)[],
): Promise<void> {
  const ids = [
    ...new Set(productIds.filter((id): id is number => typeof id === "number")),
  ];
  if (!ids.length) return;
  const visible = await db
    .select({ id: schema.product.id })
    .from(schema.product)
    .where(and(inArray(schema.product.id, ids), productVisibleTo(actor)));
  if (visible.length !== ids.length)
    throw new CollectionRuleError("not_found", "Product does not exist.");
}

/**
 * Loads visible catalog products and their related display data.
 *
 * @param db - Database used for the query.
 * @param productTypeSlug - Optional product type filter.
 * @param productSlug - Optional product slug filter.
 * @param viewer - Optional viewer controlling private and review visibility.
 * @param productIds - Optional product identifier filter.
 * @returns Visible catalog products in display order.
 * @rejects When the database query fails.
 */
async function queryProducts(
  db: Pick<Database, "select">,
  productTypeSlug?: string,
  productSlug?: string,
  viewer?: CatalogViewer,
  productIds?: number[],
): Promise<CatalogProduct[]> {
  if (productIds?.length === 0) return [];
  const compatibleButtonProduct = alias(
    schema.product,
    "compatible_button_product",
  );
  const conditions = [];
  if (productTypeSlug) {
    conditions.push(eq(schema.productType.slug, productTypeSlug));
  }
  if (productSlug) conditions.push(eq(schema.product.slug, productSlug));
  if (productIds) conditions.push(inArray(schema.product.id, productIds));
  conditions.push(productVisibleTo(viewer));

  const rows = await db
    .select({
      approvalStatus: schema.product.approvalStatus,
      bearing: schema.productDetailSpinner.bearing,
      buttonDiameter: schema.productDetailSpinner.buttonDiameter,
      buttonDiameterUnit: schema.productDetailSpinner.buttonDiameterUnit,
      compatibleButtonId: schema.productDetailSpinner.compatibleButtonId,
      compatibleButtonName: compatibleButtonProduct.name,
      createdAt:
        sql<Date>`coalesce(${schema.productDetailSpinner.createdAt}, ${schema.productDetailSpinnerButton.createdAt}, ${schema.productDetailSlider.createdAt}, ${schema.productDetailSliderPlate.createdAt}, ${schema.productDetailSliderInsert.createdAt}, ${schema.product.createdAt})`.mapWith(
          schema.product.createdAt,
        ),
      description: schema.product.description,
      diameter: schema.productDetailSpinnerButton.diameter,
      diameterUnit: schema.productDetailSpinnerButton.diameterUnit,
      id: schema.product.id,
      isPrivate: schema.product.isPrivate,
      privatedByClerkId: schema.product.privatedByClerkId,
      length: sql<
        string | null
      >`coalesce(${schema.productDetailSpinner.length}, ${schema.productDetailSlider.length})`,
      lengthUnit: sql<DimensionUnit | null>`coalesce(${schema.productDetailSpinner.lengthUnit}, ${schema.productDetailSlider.lengthUnit})`,
      makerId: schema.maker.id,
      makerName: schema.maker.name,
      makerSlug: schema.maker.slug,
      makerUrl: schema.maker.rootUrl,
      magnetConfiguration: schema.productDetailSlider.magnetConfiguration,
      magnetLayout: sql<SliderMagnetLayout | null>`coalesce(${schema.productDetailSlider.magnetLayout}, ${schema.productDetailSliderInsert.magnetLayout})`,
      tipInterchangeable: schema.productDetailPen.tipInterchangeable,
      clipInterchangeable: schema.productDetailPen.clipInterchangeable,
      topCapInterchangeable: schema.productDetailPen.topCapInterchangeable,
      actuatorInterchangeable: schema.productDetailPen.actuatorInterchangeable,
      mechanismInterchangeable:
        schema.productDetailPen.mechanismInterchangeable,
      mechanismId: schema.productDetailPenMechanism.mechanismId,
      materialAssignmentId: schema.productMaterial.id,
      materialAssignmentWeight: schema.productMaterial.weight,
      materialAssignmentWeightUnit: schema.productMaterial.weightUnit,
      materialSpecificId: schema.materialSpecific.id,
      materialSpecificName: schema.materialSpecific.name,
      materialSpecificSlug: schema.materialSpecific.slug,
      materialId: schema.material.id,
      materialName: schema.material.name,
      materialSlug: schema.material.slug,
      name: schema.product.name,
      ownerClerkId: schema.product.ownerClerkId,
      productTypeId: schema.productType.id,
      productTypeName: schema.productType.name,
      productTypeSlug: schema.productType.slug,
      refillModel: schema.productDetailRefill.model,
      slug: schema.product.slug,
      spinDiameter: schema.productDetailSpinner.spinDiameter,
      spinDiameterUnit: schema.productDetailSpinner.spinDiameterUnit,
      thickness: sql<
        string | null
      >`coalesce(${schema.productDetailSpinner.thickness}, ${schema.productDetailSpinnerButton.thickness}, ${schema.productDetailSlider.thickness})`,
      thicknessUnit: sql<DimensionUnit | null>`coalesce(${schema.productDetailSpinner.thicknessUnit}, ${schema.productDetailSpinnerButton.thicknessUnit}, ${schema.productDetailSlider.thicknessUnit})`,
      thicknessWithButton: schema.productDetailSpinner.thicknessWithButton,
      thicknessWithButtonUnit:
        schema.productDetailSpinner.thicknessWithButtonUnit,
      updatedAt: schema.product.updatedAt,
      usesInserts: schema.productDetailSlider.usesInserts,
      weight: sql<
        string | null
      >`coalesce(${schema.productDetailSpinner.weight}, ${schema.productDetailSpinnerButton.weight}, ${schema.productDetailSlider.weight})`,
      weightUnit: sql<WeightUnit | null>`coalesce(${schema.productDetailSpinner.weightUnit}, ${schema.productDetailSpinnerButton.weightUnit}, ${schema.productDetailSlider.weightUnit})`,
      width: sql<
        string | null
      >`coalesce(${schema.productDetailSpinner.width}, ${schema.productDetailSlider.width})`,
      widthUnit: sql<DimensionUnit | null>`coalesce(${schema.productDetailSpinner.widthUnit}, ${schema.productDetailSlider.widthUnit})`,
    })
    .from(schema.product)
    .innerJoin(schema.maker, eq(schema.product.makerId, schema.maker.id))
    .innerJoin(
      schema.productType,
      eq(schema.product.productTypeId, schema.productType.id),
    )
    .leftJoin(
      schema.productMaterial,
      eq(schema.product.id, schema.productMaterial.productId),
    )
    .leftJoin(
      schema.productMaterialComponent,
      eq(
        schema.productMaterial.id,
        schema.productMaterialComponent.productMaterialId,
      ),
    )
    .leftJoin(
      schema.material,
      eq(schema.productMaterialComponent.materialId, schema.material.id),
    )
    .leftJoin(
      schema.materialSpecific,
      eq(
        schema.productMaterialComponent.materialSpecificId,
        schema.materialSpecific.id,
      ),
    )
    .leftJoin(
      schema.productDetailSpinner,
      eq(schema.product.id, schema.productDetailSpinner.id),
    )
    .leftJoin(
      schema.productDetailSpinnerButton,
      eq(schema.product.id, schema.productDetailSpinnerButton.id),
    )
    .leftJoin(
      schema.productDetailSlider,
      eq(schema.product.id, schema.productDetailSlider.id),
    )
    .leftJoin(
      schema.productDetailSliderPlate,
      eq(schema.product.id, schema.productDetailSliderPlate.id),
    )
    .leftJoin(
      schema.productDetailSliderInsert,
      eq(schema.product.id, schema.productDetailSliderInsert.id),
    )
    .leftJoin(
      schema.productDetailRefill,
      eq(schema.product.id, schema.productDetailRefill.id),
    )
    .leftJoin(
      schema.productDetailPen,
      eq(schema.product.id, schema.productDetailPen.id),
    )
    .leftJoin(
      schema.productDetailPenMechanism,
      eq(schema.product.id, schema.productDetailPenMechanism.id),
    )
    .leftJoin(
      compatibleButtonProduct,
      eq(
        schema.productDetailSpinner.compatibleButtonId,
        compatibleButtonProduct.id,
      ),
    )
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(
      desc(schema.product.updatedAt),
      asc(schema.product.name),
      asc(schema.product.id),
      asc(schema.productMaterial.id),
      asc(schema.material.name),
    );

  const products = new Map<number, CatalogProduct>();
  for (const row of rows) {
    const existing = products.get(row.id);
    if (existing) {
      if (
        row.materialAssignmentId &&
        row.materialId &&
        row.materialName &&
        row.materialSlug
      ) {
        const component = {
          specific:
            row.materialSpecificId &&
            row.materialSpecificName &&
            row.materialSpecificSlug
              ? {
                  id: row.materialSpecificId,
                  name: row.materialSpecificName,
                  slug: row.materialSpecificSlug,
                }
              : null,
          id: row.materialId,
          name: row.materialName,
          slug: row.materialSlug,
        };
        const assignment = existing.materials.find(
          ({ assignmentId }) => assignmentId === row.materialAssignmentId,
        );
        if (assignment) assignment.materials.push(component);
        else
          existing.materials.push({
            assignmentId: row.materialAssignmentId,
            materials: [component],
            weight: weightMeasurement(
              row.materialAssignmentWeight,
              row.materialAssignmentWeightUnit,
            ),
          });
      }
      continue;
    }
    products.set(row.id, {
      ...(row.productTypeSlug === "pen"
        ? {
            interchangeableParts: {
              tip: row.tipInterchangeable ?? false,
              clip: row.clipInterchangeable ?? false,
              topCap: row.topCapInterchangeable ?? false,
              actuator: row.actuatorInterchangeable ?? false,
              mechanism: row.mechanismInterchangeable ?? false,
            },
          }
        : {}),
      aliases: [],
      approvalStatus: row.approvalStatus,
      bearing: row.bearing,
      buttonDiameter: dimensionMeasurement(
        row.buttonDiameter,
        row.buttonDiameterUnit,
      ),
      clickCount: row.magnetLayout ? sliderClickCount(row.magnetLayout) : null,
      compatibleButtonId: row.compatibleButtonId,
      compatibleButtonName: row.compatibleButtonName,
      canAdminister: hasPermission(viewer, "products.manage"),
      canEdit: Boolean(
        viewer?.clerkId === row.ownerClerkId ||
          hasPermission(viewer, "products.manage"),
      ),
      createdAt: row.createdAt,
      description: row.description,
      diameter: dimensionMeasurement(row.diameter, row.diameterUnit),
      compatibleParts: [],
      compatiblePens: [],
      refillCompatibility: [],
      finishOptions: [],
      imageCount: 0,
      images: [],
      includedInsert: null,
      includedPlate: null,
      id: row.id,
      length: dimensionMeasurement(row.length, row.lengthUnit),
      makerId: row.makerId,
      makerName: row.makerName,
      makerSlug: row.makerSlug,
      makerUrl: row.makerUrl,
      mechanismId: row.mechanismId,
      magnetLayout: row.magnetLayout,
      magnetConfiguration: row.magnetConfiguration,
      materials:
        row.materialAssignmentId &&
        row.materialId &&
        row.materialName &&
        row.materialSlug
          ? [
              {
                assignmentId: row.materialAssignmentId,
                materials: [
                  {
                    specific:
                      row.materialSpecificId &&
                      row.materialSpecificName &&
                      row.materialSpecificSlug
                        ? {
                            id: row.materialSpecificId,
                            name: row.materialSpecificName,
                            slug: row.materialSpecificSlug,
                          }
                        : null,
                    id: row.materialId,
                    name: row.materialName,
                    slug: row.materialSlug,
                  },
                ],
                weight: weightMeasurement(
                  row.materialAssignmentWeight,
                  row.materialAssignmentWeightUnit,
                ),
              },
            ]
          : [],
      name: row.name,
      refillModel: row.refillModel,
      refillOfferings: [],
      ownerClerkId: row.ownerClerkId,
      isPrivate: row.isPrivate,
      isAdminPrivate:
        row.isPrivate &&
        row.privatedByClerkId !== null &&
        row.privatedByClerkId !== row.ownerClerkId,
      isOwner: viewer?.clerkId === row.ownerClerkId,
      productTypeId: row.productTypeId,
      productTypeName: row.productTypeName,
      productTypeSlug: catalogProductType(row.productTypeSlug),
      productLinks: [],
      slug: row.slug,
      spinDiameter: dimensionMeasurement(
        row.spinDiameter,
        row.spinDiameterUnit,
      ),
      thickness: dimensionMeasurement(row.thickness, row.thicknessUnit),
      thicknessWithButton: dimensionMeasurement(
        row.thicknessWithButton,
        row.thicknessWithButtonUnit,
      ),
      updatedAt: row.updatedAt,
      weight: weightMeasurement(row.weight, row.weightUnit),
      width: dimensionMeasurement(row.width, row.widthUnit),
      usesInserts: row.usesInserts,
    });
  }
  const result = [...products.values()];
  await Promise.all([
    loadFountainPenProducts(db, result, viewer),
    loadFinishOptions(db, result),
    loadPensCatalogDetails(db, result, viewer),
    loadProductImages(db, result, viewer),
    loadProductLinks(db, result),
    loadProductRelationships(db, result, viewer),
  ]);
  for (const product of result) {
    product.clickCount = product.magnetLayout
      ? sliderClickCount(product.magnetLayout)
      : null;
  }
  return result;
}

/**
 * Hydrates ordered external links for visible products.
 *
 * @param db - Catalog database used for the link query.
 * @param products - Visible products receiving ordered links.
 * @rejects When product links cannot be loaded.
 */
async function loadProductLinks(
  db: Pick<Database, "select">,
  products: CatalogProduct[],
) {
  if (!products.length) return;
  const rows = await db
    .select({
      id: schema.productLink.id,
      isValid: schema.productLink.isValid,
      position: schema.productLink.position,
      productId: schema.productLink.productId,
      url: schema.productLink.url,
    })
    .from(schema.productLink)
    .where(
      inArray(
        schema.productLink.productId,
        products.map(({ id }) => id),
      ),
    )
    .orderBy(
      asc(schema.productLink.productId),
      asc(schema.productLink.position),
      asc(schema.productLink.id),
    );
  const productsById = new Map(
    products.map((product) => [product.id, product]),
  );
  for (const { productId, ...link } of rows)
    productsById.get(productId)?.productLinks.push(link);
}

/**
 * Hydrates Pens aliases, compatible parts, refill offerings, and reverse compatibility.
 *
 * @param db - Database used for Pens catalog reads.
 * @param products - Visible products receiving Pens-specific public details.
 * @param viewer - Optional viewer controlling compatible-part visibility.
 * @rejects When any Pens catalog query fails.
 */
async function loadPensCatalogDetails(
  db: Pick<Database, "select">,
  products: CatalogProduct[],
  viewer?: CatalogViewer,
) {
  if (!products.length) return;
  const productIds = products.map(({ id }) => id);
  const refillIds = products
    .filter(({ productTypeSlug }) => productTypeSlug === "refill")
    .map(({ id }) => id);
  const partProduct = alias(schema.product, "compatible_part_product");
  const partType = alias(schema.productType, "compatible_part_type");
  const [aliases, compatibleParts, offerings, memberships] = await Promise.all([
    db
      .select({
        label: schema.productAlias.label,
        productId: schema.productAlias.productId,
      })
      .from(schema.productAlias)
      .where(inArray(schema.productAlias.productId, productIds))
      .orderBy(asc(schema.productAlias.label)),
    db
      .select({
        approvalStatus: partProduct.approvalStatus,
        isPrivate: partProduct.isPrivate,
        name: partProduct.name,
        ownerClerkId: partProduct.ownerClerkId,
        requiresCustomization: schema.penCompatiblePart.requiresCustomization,
        partProductId: schema.penCompatiblePart.partProductId,
        penProductId: schema.penCompatiblePart.penProductId,
        productTypeName: partType.name,
        productTypeSlug: partType.slug,
        slug: partProduct.slug,
      })
      .from(schema.penCompatiblePart)
      .innerJoin(
        partProduct,
        eq(schema.penCompatiblePart.partProductId, partProduct.id),
      )
      .innerJoin(partType, eq(partProduct.productTypeId, partType.id))
      .where(inArray(schema.penCompatiblePart.penProductId, productIds))
      .orderBy(
        asc(schema.penCompatiblePart.penProductId),
        asc(partType.name),
        asc(partProduct.name),
      ),
    refillIds.length
      ? db
          .select({
            id: schema.refillOffering.id,
            inkColor: schema.refillInkColor.name,
            refillProductId: schema.refillOffering.refillProductId,
            tipSize: schema.refillOffering.tipSize,
            tipStyle: schema.refillTipStyle.name,
          })
          .from(schema.refillOffering)
          .innerJoin(
            schema.refillInkColor,
            eq(schema.refillOffering.inkColorId, schema.refillInkColor.id),
          )
          .innerJoin(
            schema.refillTipStyle,
            eq(schema.refillOffering.tipStyleId, schema.refillTipStyle.id),
          )
          .where(inArray(schema.refillOffering.refillProductId, refillIds))
          .orderBy(
            asc(schema.refillOffering.tipSize),
            asc(schema.refillInkColor.name),
          )
      : Promise.resolve([]),
    refillIds.length
      ? db
          .select({
            groupId: schema.refillCompatibilityGroupMembership.groupId,
            refillProductId:
              schema.refillCompatibilityGroupMembership.refillProductId,
          })
          .from(schema.refillCompatibilityGroupMembership)
          .where(
            inArray(
              schema.refillCompatibilityGroupMembership.refillProductId,
              refillIds,
            ),
          )
      : Promise.resolve([]),
  ]);
  const rolesByProduct = await loadPenPartRoles(db, [
    ...productIds,
    ...compatibleParts.map(({ partProductId }) => partProductId),
  ]);
  for (const product of products) {
    if (Object.hasOwn(penPartInterchangeabilityKeys, product.productTypeSlug))
      product.penPartRoles = getPenPartRoles({
        ...product,
        penPartRoles: rolesByProduct.get(product.id),
      });
  }
  const productsById = new Map(
    products.map((product) => [product.id, product]),
  );
  for (const row of aliases)
    productsById.get(row.productId)?.aliases.push(row.label);
  for (const part of compatibleParts) {
    if (
      !hasPermission(viewer, "products.manage") &&
      !(part.approvalStatus === "approved" && !part.isPrivate) &&
      part.ownerClerkId !== viewer?.clerkId
    )
      continue;
    productsById.get(part.penProductId)?.compatibleParts.push({
      id: part.partProductId,
      requiresCustomization: part.requiresCustomization,
      penPartRoles: getPenPartRoles({
        productTypeSlug: part.productTypeSlug,
        penPartRoles: rolesByProduct.get(part.partProductId),
      }),
      name: part.name,
      productTypeName: part.productTypeName,
      productTypeSlug: catalogProductType(part.productTypeSlug),
      slug: part.slug,
    });
  }
  const summaries = products.flatMap((product) => [
    product,
    ...product.compatibleParts,
  ]);
  const actuation = await loadPenActuation(
    db,
    summaries.map(({ id }) => id),
    viewer,
  );
  for (const part of summaries)
    part.actuatedMechanisms = actuation.forward.get(part.id) ?? [];
  for (const product of products)
    product.actuatingParts = actuation.reverse.get(product.id) ?? [];
  for (const offering of offerings) {
    productsById.get(offering.refillProductId)?.refillOfferings.push({
      id: offering.id,
      inkColor: offering.inkColor,
      tipSize: offering.tipSize,
      tipStyle: offering.tipStyle,
    });
  }
  const directCompatibility = await db
    .select({
      penProductId: schema.refillCompatibilityAssertion.penProductId,
      targetGroupId: schema.refillCompatibilityAssertion.targetGroupId,
      targetRefillProductId:
        schema.refillCompatibilityAssertion.targetRefillProductId,
    })
    .from(schema.refillCompatibilityAssertion)
    .where(
      inArray(schema.refillCompatibilityAssertion.penProductId, productIds),
    );
  for (const assertion of directCompatibility)
    productsById
      .get(assertion.penProductId)
      ?.refillCompatibility.push(assertion);
  if (!refillIds.length) return;
  const groupIds = [...new Set(memberships.map(({ groupId }) => groupId))];
  const penProduct = alias(schema.product, "compatible_pen_product");
  const assertions = await db
    .select({
      penProductId: schema.refillCompatibilityAssertion.penProductId,
      penName: penProduct.name,
      penSlug: penProduct.slug,
      targetGroupId: schema.refillCompatibilityAssertion.targetGroupId,
      targetRefillProductId:
        schema.refillCompatibilityAssertion.targetRefillProductId,
    })
    .from(schema.refillCompatibilityAssertion)
    .innerJoin(
      penProduct,
      eq(schema.refillCompatibilityAssertion.penProductId, penProduct.id),
    )
    .where(
      and(
        or(
          inArray(
            schema.refillCompatibilityAssertion.targetRefillProductId,
            refillIds,
          ),
          groupIds.length
            ? inArray(
                schema.refillCompatibilityAssertion.targetGroupId,
                groupIds,
              )
            : undefined,
        ),
        eq(penProduct.approvalStatus, "approved"),
        eq(penProduct.isPrivate, false),
      ),
    );
  const groupsByRefill = new Map<number, Set<number>>();
  for (const membership of memberships) {
    const groups = groupsByRefill.get(membership.refillProductId) ?? new Set();
    groups.add(membership.groupId);
    groupsByRefill.set(membership.refillProductId, groups);
  }
  for (const refillId of refillIds) {
    const compatible = new Map<number, CatalogCompatiblePen>();
    const matching = assertions
      .filter(
        (assertion) =>
          assertion.targetRefillProductId === refillId ||
          (assertion.targetGroupId !== null &&
            groupsByRefill.get(refillId)?.has(assertion.targetGroupId)),
      )
      .sort(
        (a, b) =>
          Number(b.targetRefillProductId === refillId) -
          Number(a.targetRefillProductId === refillId),
      );
    for (const assertion of matching) {
      if (compatible.has(assertion.penProductId)) continue;
      compatible.set(assertion.penProductId, {
        id: assertion.penProductId,
        name: assertion.penName,
        slug: assertion.penSlug,
      });
    }
    productsById
      .get(refillId)
      ?.compatiblePens.push(
        ...[...compatible.values()].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      );
  }
}

/**
 * Loads visible exact inclusion relationships.
 *
 * @param db - Database used for relationship queries.
 * @param products - Hydrated products receiving relationship data.
 * @param viewer - Optional viewer controlling related-product visibility.
 * @rejects When a relationship query fails.
 */
async function loadProductRelationships(
  db: Pick<Database, "select">,
  products: CatalogProduct[],
  viewer?: CatalogViewer,
) {
  if (!products.length) return;
  const productIds = products.map(({ id }) => id);
  const relatedProduct = alias(schema.product, "relationship_related_product");
  const relatedType = alias(schema.productType, "relationship_related_type");
  const relatedVisibility = hasPermission(viewer, "products.manage")
    ? undefined
    : viewer?.clerkId
      ? sql`((${relatedProduct.approvalStatus} = 'approved' and ${relatedProduct.isPrivate} = false) or ${relatedProduct.ownerClerkId} = ${viewer.clerkId})`
      : and(
          eq(relatedProduct.approvalStatus, "approved"),
          eq(relatedProduct.isPrivate, false),
        );
  const [inserts, plates] = await Promise.all([
    db
      .select({
        id: relatedProduct.id,
        magnetLayout: schema.productDetailSliderInsert.magnetLayout,
        name: relatedProduct.name,
        productId: schema.productDetailSlider.id,
        productTypeSlug: relatedType.slug,
        slug: relatedProduct.slug,
      })
      .from(schema.productDetailSlider)
      .innerJoin(
        relatedProduct,
        eq(
          schema.productDetailSlider.includedInsertProductId,
          relatedProduct.id,
        ),
      )
      .innerJoin(relatedType, eq(relatedProduct.productTypeId, relatedType.id))
      .innerJoin(
        schema.productDetailSliderInsert,
        eq(relatedProduct.id, schema.productDetailSliderInsert.id),
      )
      .where(
        and(
          inArray(schema.productDetailSlider.id, productIds),
          relatedVisibility,
        ),
      )
      .orderBy(asc(relatedProduct.name)),
    db
      .select({
        id: relatedProduct.id,
        name: relatedProduct.name,
        productId: schema.productDetailSlider.id,
        productTypeSlug: relatedType.slug,
        slug: relatedProduct.slug,
      })
      .from(schema.productDetailSlider)
      .innerJoin(
        relatedProduct,
        eq(
          schema.productDetailSlider.includedPlateProductId,
          relatedProduct.id,
        ),
      )
      .innerJoin(relatedType, eq(relatedProduct.productTypeId, relatedType.id))
      .where(
        and(
          inArray(schema.productDetailSlider.id, productIds),
          relatedVisibility,
        ),
      ),
  ]);
  const productsById = new Map(
    products.map((product) => [product.id, product]),
  );
  for (const insert of inserts) {
    if (insert.productTypeSlug !== "slider-insert") continue;
    const slider = productsById.get(insert.productId);
    if (!slider) continue;
    slider.includedInsert = {
      id: insert.id,
      name: insert.name,
      productTypeSlug: insert.productTypeSlug,
      slug: insert.slug,
    };
    slider.magnetLayout = insert.magnetLayout;
  }
  for (const plate of plates) {
    if (plate.productTypeSlug !== "slider-plate") continue;
    const slider = productsById.get(plate.productId);
    if (!slider) continue;
    slider.includedPlate = {
      id: plate.id,
      name: plate.name,
      productTypeSlug: plate.productTypeSlug,
      slug: plate.slug,
    };
  }
}

/**
 * Loads product images.
 *
 * @param db - Application database.
 * @param products - Products.
 * @param viewer - Optional catalog viewer.
 * @rejects When the required catalog data cannot be queried.
 */
async function loadProductImages(
  db: Pick<Database, "select">,
  products: CatalogProduct[],
  viewer?: CatalogViewer,
) {
  if (!products.length) return;
  const productById = new Map(products.map((product) => [product.id, product]));
  const rows = await db
    .select({
      contentType: schema.productImage.contentType,
      createdAt: schema.productImage.createdAt,
      deletedAt: schema.productImage.deletedAt,
      deletedByClerkId: schema.productImage.deletedByClerkId,
      deletedByRole: schema.productImage.deletedByRole,
      fileName: schema.productImage.fileName,
      id: schema.productImage.id,
      objectPath: schema.productImage.objectPath,
      position: schema.productImage.position,
      productId: schema.productImage.productId,
      size: schema.productImage.size,
      url: schema.productImage.url,
    })
    .from(schema.productImage)
    .where(inArray(schema.productImage.productId, [...productById.keys()]))
    .orderBy(asc(schema.productImage.position), asc(schema.productImage.id));
  for (const row of rows) {
    const product = productById.get(row.productId);
    if (!product) continue;
    const canSeeDeleted =
      hasPermission(viewer, "products.manage") ||
      (viewer?.clerkId === product.ownerClerkId &&
        row.deletedByRole === "owner");
    if (row.deletedAt && !canSeeDeleted) continue;
    if (!row.deletedAt) product.imageCount += 1;
    product.images.push({
      contentType: row.contentType,
      createdAt: row.createdAt,
      deletedAt: row.deletedAt,
      deletedByClerkId: row.deletedByClerkId,
      deletedByRole: row.deletedByRole,
      fileName: row.fileName,
      id: row.id,
      objectPath: row.objectPath,
      position: row.position,
      size: row.size,
      url: row.url,
    });
  }
}

/**
 * Loads finish options.
 *
 * @param db - Application database.
 * @param products - Products.
 * @rejects When the required catalog data cannot be queried.
 */
async function loadFinishOptions(
  db: Pick<Database, "select">,
  products: CatalogProduct[],
) {
  if (!products.length) return;

  const options = await db
    .select({
      colorEffectId: schema.colorEffect.id,
      colorEffectName: schema.colorEffect.name,
      colorEffectSlug: schema.colorEffect.slug,
      id: schema.finishOption.id,
      patternId: schema.pattern.id,
      patternName: schema.pattern.name,
      patternSlug: schema.pattern.slug,
      productId: schema.finishOption.productId,
    })
    .from(schema.finishOption)
    .leftJoin(
      schema.colorEffect,
      eq(schema.finishOption.colorEffectId, schema.colorEffect.id),
    )
    .leftJoin(
      schema.pattern,
      eq(schema.finishOption.patternId, schema.pattern.id),
    )
    .where(
      inArray(
        schema.finishOption.productId,
        products.map(({ id }) => id),
      ),
    )
    .orderBy(asc(schema.finishOption.position));

  if (!options.length) return;
  const loadedOptions = await loadFinishOptionComponents(db, options);
  const productsById = new Map(
    products.map((product) => [product.id, product]),
  );

  for (const option of options) {
    const product = option.productId
      ? productsById.get(option.productId)
      : undefined;
    const loaded = loadedOptions.get(option.id);
    if (product && loaded) product.finishOptions.push(loaded);
  }
}

/**
 * Loads finish option components.
 *
 * @param db - Application database.
 * @param options - Finish-option identities and effects to hydrate.
 * @returns Matching finish option components, when available.
 * @rejects When the required catalog data cannot be queried.
 */
async function loadFinishOptionComponents(
  db: Pick<Database, "select">,
  options: Array<{
    /**
     * Color effect identifier.
     */
    colorEffectId: number | null;
    /**
     * Color effect name.
     */
    colorEffectName: string | null;
    /**
     * Color effect slug.
     */
    colorEffectSlug: string | null;
    /**
     * Database identifier.
     */
    id: number;
    /** Pattern identifier. */
    patternId: number | null;
    /** Pattern name. */
    patternName: string | null;
    /** Pattern slug. */
    patternSlug: string | null;
  }>,
): Promise<Map<number, CatalogFinishOption>> {
  if (!options.length) return new Map();
  const optionIds = options.map(({ id }) => id);
  const [finishes, colors] = await Promise.all([
    db
      .select({
        finishOptionId: schema.finishOptionFinish.finishOptionId,
        id: schema.finish.id,
        name: schema.finish.name,
        slug: schema.finish.slug,
      })
      .from(schema.finishOptionFinish)
      .innerJoin(
        schema.finish,
        eq(schema.finishOptionFinish.finishId, schema.finish.id),
      )
      .where(inArray(schema.finishOptionFinish.finishOptionId, optionIds))
      .orderBy(asc(schema.finishOptionFinish.position)),
    db
      .select({
        finishOptionId: schema.finishOptionColor.finishOptionId,
        hex: schema.color.hex,
        id: schema.color.id,
        name: schema.color.name,
        slug: schema.color.slug,
      })
      .from(schema.finishOptionColor)
      .innerJoin(
        schema.color,
        eq(schema.finishOptionColor.colorId, schema.color.id),
      )
      .where(inArray(schema.finishOptionColor.finishOptionId, optionIds))
      .orderBy(asc(schema.finishOptionColor.position)),
  ]);
  const result = new Map<number, CatalogFinishOption>();

  for (const option of options) {
    result.set(option.id, {
      colorEffect:
        option.colorEffectId && option.colorEffectName && option.colorEffectSlug
          ? {
              id: option.colorEffectId,
              name: option.colorEffectName,
              slug: option.colorEffectSlug,
            }
          : null,
      colors: colors
        .filter(({ finishOptionId }) => finishOptionId === option.id)
        .map(({ hex, id, name, slug }) => ({ hex, id, name, slug })),
      finishes: finishes
        .filter(({ finishOptionId }) => finishOptionId === option.id)
        .map(({ id, name, slug }) => ({ id, name, slug })),
      id: option.id,
      pattern:
        option.patternId && option.patternName && option.patternSlug
          ? {
              id: option.patternId,
              name: option.patternName,
              slug: option.patternSlug,
            }
          : null,
    });
  }
  return result;
}

/**
 * Loads owned collection items subject to visibility and identity filters.
 *
 * @param db - Database used for the query.
 * @param actorClerkId - Optional collection owner Clerk identifier.
 * @param collectionItemId - Optional collection item identifier.
 * @param options - Visibility, owner, collection, and product filters.
 * @returns Matching collection items with effective product data.
 * @rejects When the database query fails.
 */
async function queryOwnedItems(
  db: Database,
  actorClerkId?: string,
  collectionItemId?: number,
  options: {
    /**
     * Collection identifier.
     */
    collectionId?: number;
    /**
     * Include private.
     */
    includePrivate?: boolean;
    /** Maker identifier. */
    makerId?: number;
    /** Include departed items for direct owner or staff editing. */
    includeDeparted?: boolean;
    /** Allow anonymous latest Sold departures only in status Trends. */
    includePublicDeparted?: boolean;
    /**
     * Directly assigned material identifier.
     */
    materialId?: number;
    /** Exact canonical specific identifier, scoped by materialId. */
    materialSpecificId?: number;
    /**
     * Owner database user identifier.
     */
    ownerUserId?: number;
    /**
     * Product identifier.
     */
    productId?: number;
    /**
     * Public only.
     */
    publicOnly?: boolean;
    /**
     * Viewer Clerk user identifier.
     */
    viewerClerkId?: string;
    /**
     * Viewer can manage.
     */
    viewerCanManage?: boolean;
  } = {},
): Promise<
  Array<
    UserCollectionItem & {
      /** Current ownership state used by status Trends. */
      currentlyOwned: boolean;
    }
  >
> {
  const privacyInheritedFromItemId = sql<number | null>`coalesce(
    (select id from collection_detail_spinner where installed_button_id = ${schema.collectionItem.id}),
    (select id from collection_detail_slider where installed_plate_id = ${schema.collectionItem.id}),
    (select id from collection_detail_slider where installed_insert_id = ${schema.collectionItem.id}),
    (select id from collection_detail_fountain_pen where installed_nib_collection_item_id = ${schema.collectionItem.id}),
    (select pen_collection_item_id from collection_item_installed_pen_part where part_collection_item_id = ${schema.collectionItem.id})
  )`;
  const effectiveItemIsPrivate = effectiveCollectionItemIsPrivate();
  const conditions = options.includeDeparted
    ? []
    : [
        eq(schema.collectionItem.owned, true),
        isNull(schema.collectionItem.soldAt),
      ];
  if (actorClerkId !== undefined) {
    conditions.push(eq(schema.user.clerkId, actorClerkId));
  }
  if (collectionItemId !== undefined) {
    conditions.push(eq(schema.collectionItem.id, collectionItemId));
  }
  if (options.collectionId !== undefined) {
    conditions.push(
      eq(schema.collectionItem.collectionId, options.collectionId),
    );
  }
  if (
    options.materialId !== undefined ||
    options.materialSpecificId !== undefined
  )
    conditions.push(sql`exists (
      select 1
      from collection_item_material snapshot_material
      where snapshot_material.collection_item_id = ${schema.collectionItem.id}
        ${options.materialId === undefined ? sql`` : sql`and snapshot_material.material_id = ${options.materialId}`}
        ${options.materialSpecificId === undefined ? sql`` : sql`and snapshot_material.material_specific_id = ${options.materialSpecificId}`}
    )`);
  if (options.makerId !== undefined) {
    conditions.push(eq(schema.maker.id, options.makerId));
  }
  if (options.ownerUserId !== undefined) {
    conditions.push(eq(schema.collectionItem.ownerId, options.ownerUserId));
  }
  if (options.productId !== undefined) {
    conditions.push(eq(schema.product.id, options.productId));
  }
  const publicItem = publicCollectionItemCondition(
    options.includePublicDeparted,
  );
  if (options.publicOnly) {
    conditions.push(publicItem);
  } else if (!options.includePrivate) {
    conditions.push(
      options.viewerClerkId
        ? sql`(${publicItem} or ${schema.user.clerkId} = ${options.viewerClerkId})`
        : publicItem,
    );
  }
  const rows = await db
    .select({
      approvalStatus: schema.collectionItem.approvalStatus,
      bearingOverride: schema.collectionDetailSpinner.bearing,
      productBearing: schema.productDetailSpinner.bearing,
      metadataPubliclyVisible: publicCollectionItemCondition(
        options.includePublicDeparted,
      ),
      currentlyOwned: sql<boolean>`${schema.collectionItem.owned} and ${schema.collectionItem.soldAt} is null`,
      collectionId: schema.userCollection.id,
      collectionItemId: schema.collectionItem.id,
      serialNumber: schema.collectionItem.serialNumber,
      collectionIsPrivate: schema.userCollection.isPrivate,
      collectionName: schema.userCollection.name,
      displayName: sql<string>`coalesce(${schema.collectionItem.displayName}, ${schema.product.name})`,
      descriptionOverride: schema.collectionItem.description,
      productDescription: schema.product.description,
      colorEffectId: schema.colorEffect.id,
      colorEffectName: schema.colorEffect.name,
      colorEffectSlug: schema.colorEffect.slug,
      finishOptionId: schema.finishOption.id,
      installedButtonId: schema.collectionDetailSpinner.installedButtonId,
      installedButtonPubliclyAvailable: sql<boolean>`case
        when ${schema.collectionDetailSpinner.installedButtonId} is null then true
        else exists (
          select 1
          from collection_item component
          inner join users component_owner on component_owner.id = component.owner_id
          inner join collection_detail_spinner_button button on button.id = component.id
          inner join product component_product on component_product.id = button.product_spinner_button_id
          where component.id = ${schema.collectionDetailSpinner.installedButtonId}
            and component.approval_status = 'approved'
            and component_product.approval_status = 'approved'
            and component_product.is_private = false
            and not (
              component.is_private = true
              and component.privated_by_clerk_id is not null
              and component.privated_by_clerk_id <> component_owner.clerk_id
            )
        )
      end`,
      installedInsertId: schema.collectionDetailSlider.installedInsertId,
      installedInsertPubliclyAvailable: sql<boolean>`case
        when ${schema.collectionDetailSlider.installedInsertId} is null then true
        else exists (
          select 1
          from collection_item component
          inner join users component_owner on component_owner.id = component.owner_id
          inner join collection_detail_slider_insert slider_insert on slider_insert.id = component.id
          inner join product component_product on component_product.id = slider_insert.product_slider_insert_id
          where component.id = ${schema.collectionDetailSlider.installedInsertId}
            and component.approval_status = 'approved'
            and component_product.approval_status = 'approved'
            and component_product.is_private = false
            and not (
              component.is_private = true
              and component.privated_by_clerk_id is not null
              and component.privated_by_clerk_id <> component_owner.clerk_id
            )
        )
      end`,
      installedOnSliderId: sql<number | null>`coalesce(
        (select id from collection_detail_slider where installed_plate_id = ${schema.collectionItem.id}),
        (select id from collection_detail_slider where installed_insert_id = ${schema.collectionItem.id})
      )`,
      installedPlateId: schema.collectionDetailSlider.installedPlateId,
      installedPlatePubliclyAvailable: sql<boolean>`case
        when ${schema.collectionDetailSlider.installedPlateId} is null then true
        else exists (
          select 1
          from collection_item component
          inner join users component_owner on component_owner.id = component.owner_id
          inner join collection_detail_slider_plate slider_plate on slider_plate.id = component.id
          inner join product component_product on component_product.id = slider_plate.product_slider_plate_id
          where component.id = ${schema.collectionDetailSlider.installedPlateId}
            and component.approval_status = 'approved'
            and component_product.approval_status = 'approved'
            and component_product.is_private = false
            and not (
              component.is_private = true
              and component.privated_by_clerk_id is not null
              and component.privated_by_clerk_id <> component_owner.clerk_id
            )
        )
      end`,
      installedRefillOfferingId:
        schema.collectionDetailPen.installedRefillOfferingId,
      installedRefillProductId:
        schema.collectionDetailPen.installedRefillProductId,
      installedInsertProductId: sql<number | null>`(
        select product_slider_insert_id
        from collection_detail_slider_insert
        where id = ${schema.collectionDetailSlider.installedInsertId}
      )`,
      isPrivate: effectiveItemIsPrivate,
      privacyInheritedFromItemId,
      savedIsPrivate: schema.collectionItem.isPrivate,
      privatedByClerkId: schema.collectionItem.privatedByClerkId,
      makerId: schema.maker.id,
      makerName: schema.maker.name,
      makerSlug: schema.maker.slug,
      makerUrl: schema.maker.rootUrl,
      name: schema.product.name,
      ownerClerkId: schema.user.clerkId,
      ownerImageUrl: schema.user.imageUrl,
      ownerIsProfilePublic: schema.userSettings.isProfilePublic,
      ownerUsername: schema.user.username,
      ownerUserId: schema.user.id,
      productId: schema.product.id,
      productSlug: schema.product.slug,
      productTypeId: schema.productType.id,
      productTypeName: schema.productType.name,
      patternId: schema.pattern.id,
      patternName: schema.pattern.name,
      patternSlug: schema.pattern.slug,
      sourceProductFinishOptionId:
        schema.finishOption.sourceProductFinishOptionId,
      spinnerId: schema.collectionDetailSpinner.id,
      buttonId: schema.collectionDetailSpinnerButton.id,
      penId: schema.collectionDetailPen.id,
      penActuatorId: schema.collectionDetailPenActuator.id,
      penClipId: schema.collectionDetailPenClip.id,
      penMechanismId: schema.collectionDetailPenMechanism.id,
      penTipId: schema.collectionDetailPenTip.id,
      penTopCapId: schema.collectionDetailPenTopCap.id,
      sliderId: schema.collectionDetailSlider.id,
      sliderInsertId: schema.collectionDetailSliderInsert.id,
      magnetConfiguration: schema.collectionDetailSlider.magnetConfiguration,
      sliderPlateId: schema.collectionDetailSliderPlate.id,
      productTypeSlug: schema.productType.slug,
      updatedAt: schema.collectionItem.updatedAt,
    })
    .from(schema.collectionItem)
    .innerJoin(schema.user, eq(schema.collectionItem.ownerId, schema.user.id))
    .leftJoin(
      schema.userSettings,
      eq(schema.userSettings.userId, schema.user.id),
    )
    .innerJoin(
      schema.userCollection,
      eq(schema.collectionItem.collectionId, schema.userCollection.id),
    )
    .leftJoin(
      schema.finishOption,
      eq(schema.collectionItem.id, schema.finishOption.collectionItemId),
    )
    .leftJoin(
      schema.colorEffect,
      eq(schema.finishOption.colorEffectId, schema.colorEffect.id),
    )
    .leftJoin(
      schema.pattern,
      eq(schema.finishOption.patternId, schema.pattern.id),
    )
    .leftJoin(
      schema.collectionDetailSpinner,
      eq(schema.collectionItem.id, schema.collectionDetailSpinner.id),
    )
    .leftJoin(
      schema.collectionDetailSpinnerButton,
      eq(schema.collectionItem.id, schema.collectionDetailSpinnerButton.id),
    )
    .leftJoin(
      schema.collectionDetailSlider,
      eq(schema.collectionItem.id, schema.collectionDetailSlider.id),
    )
    .leftJoin(
      schema.collectionDetailSliderPlate,
      eq(schema.collectionItem.id, schema.collectionDetailSliderPlate.id),
    )
    .leftJoin(
      schema.collectionDetailSliderInsert,
      eq(schema.collectionItem.id, schema.collectionDetailSliderInsert.id),
    )
    .leftJoin(
      schema.collectionDetailFountainPen,
      eq(schema.collectionItem.id, schema.collectionDetailFountainPen.id),
    )
    .leftJoin(
      schema.collectionDetailNib,
      eq(schema.collectionItem.id, schema.collectionDetailNib.id),
    )
    .leftJoin(
      schema.collectionDetailPen,
      eq(schema.collectionItem.id, schema.collectionDetailPen.id),
    )
    .leftJoin(
      schema.collectionDetailPenActuator,
      eq(schema.collectionItem.id, schema.collectionDetailPenActuator.id),
    )
    .leftJoin(
      schema.collectionDetailPenClip,
      eq(schema.collectionItem.id, schema.collectionDetailPenClip.id),
    )
    .leftJoin(
      schema.collectionDetailPenMechanism,
      eq(schema.collectionItem.id, schema.collectionDetailPenMechanism.id),
    )
    .leftJoin(
      schema.collectionDetailPenTip,
      eq(schema.collectionItem.id, schema.collectionDetailPenTip.id),
    )
    .leftJoin(
      schema.collectionDetailPenTopCap,
      eq(schema.collectionItem.id, schema.collectionDetailPenTopCap.id),
    )
    .innerJoin(
      schema.product,
      eq(
        schema.product.id,
        sql`coalesce(${schema.collectionDetailSpinner.productSpinnerId}, ${schema.collectionDetailSpinnerButton.productSpinnerButtonId}, ${schema.collectionDetailSlider.productSliderId}, ${schema.collectionDetailSliderPlate.productSliderPlateId}, ${schema.collectionDetailSliderInsert.productSliderInsertId}, ${schema.collectionDetailFountainPen.productFountainPenId}, ${schema.collectionDetailNib.productNibId}, ${schema.collectionDetailPen.productPenId}, ${schema.collectionDetailPenActuator.productPenActuatorId}, ${schema.collectionDetailPenClip.productPenClipId}, ${schema.collectionDetailPenMechanism.productPenMechanismId}, ${schema.collectionDetailPenTip.productPenTipId}, ${schema.collectionDetailPenTopCap.productPenTopCapId})`,
      ),
    )
    .innerJoin(schema.maker, eq(schema.product.makerId, schema.maker.id))
    .leftJoin(
      schema.productDetailSpinner,
      eq(schema.product.id, schema.productDetailSpinner.id),
    )
    .innerJoin(
      schema.productType,
      eq(schema.product.productTypeId, schema.productType.id),
    )
    .where(and(...conditions))
    .orderBy(desc(schema.collectionItem.updatedAt));
  const visibleRows = rows.filter(
    ({ collectionIsPrivate, isPrivate, ownerClerkId, ownerUserId }) =>
      (!options.publicOnly || (!collectionIsPrivate && !isPrivate)) &&
      (actorClerkId === undefined || ownerClerkId === actorClerkId) &&
      (options.ownerUserId === undefined ||
        ownerUserId === options.ownerUserId),
  );
  const materialRows = visibleRows.length
    ? await db
        .select({
          collectionItemId: schema.collectionItemMaterial.collectionItemId,
          materialSpecificId: schema.materialSpecific.id,
          materialSpecificName: schema.materialSpecific.name,
          materialSpecificSlug: schema.materialSpecific.slug,
          materialId: schema.material.id,
          materialName: schema.material.name,
          materialSlug: schema.material.slug,
        })
        .from(schema.collectionItemMaterial)
        .innerJoin(
          schema.material,
          eq(schema.collectionItemMaterial.materialId, schema.material.id),
        )
        .leftJoin(
          schema.materialSpecific,
          eq(
            schema.collectionItemMaterial.materialSpecificId,
            schema.materialSpecific.id,
          ),
        )
        .where(
          inArray(
            schema.collectionItemMaterial.collectionItemId,
            visibleRows.map(({ collectionItemId }) => collectionItemId),
          ),
        )
        .orderBy(asc(schema.material.name), asc(schema.materialSpecific.name))
    : [];
  const materialsByItem = new Map<number, ProductMaterialComponent[]>();
  for (const row of materialRows) {
    const materials = materialsByItem.get(row.collectionItemId) ?? [];
    materials.push({
      id: row.materialId,
      name: row.materialName,
      slug: row.materialSlug,
      specific:
        row.materialSpecificId &&
        row.materialSpecificName &&
        row.materialSpecificSlug
          ? {
              id: row.materialSpecificId,
              name: row.materialSpecificName,
              slug: row.materialSpecificSlug,
            }
          : null,
    });
    materialsByItem.set(row.collectionItemId, materials);
  }
  const finishOptions = await loadFinishOptionComponents(
    db,
    visibleRows.flatMap((row) =>
      row.finishOptionId
        ? [
            {
              colorEffectId: row.colorEffectId,
              colorEffectName: row.colorEffectName,
              colorEffectSlug: row.colorEffectSlug,
              id: row.finishOptionId,
              patternId: row.patternId,
              patternName: row.patternName,
              patternSlug: row.patternSlug,
            },
          ]
        : [],
    ),
  );
  const items: Array<
    UserCollectionItem & {
      /** Current ownership state used by status Trends. */
      currentlyOwned: boolean;
    }
  > = visibleRows.map((row) => {
    const canSeeUnavailableComponents = Boolean(
      options.viewerCanManage || options.viewerClerkId === row.ownerClerkId,
    );
    const installedButtonUnavailable = Boolean(
      row.installedButtonId !== null &&
        !row.installedButtonPubliclyAvailable &&
        !canSeeUnavailableComponents,
    );
    const installedInsertUnavailable = Boolean(
      row.installedInsertId !== null &&
        !row.installedInsertPubliclyAvailable &&
        !canSeeUnavailableComponents,
    );
    const installedPlateUnavailable = Boolean(
      row.installedPlateId !== null &&
        !row.installedPlatePubliclyAvailable &&
        !canSeeUnavailableComponents,
    );
    return {
      currentlyOwned: row.currentlyOwned,
      approvalStatus: row.approvalStatus,
      bearing: row.bearingOverride ?? row.productBearing,
      bearingOverride: row.bearingOverride,
      canAdminister: Boolean(options.viewerCanManage),
      canEdit: Boolean(
        options.viewerCanManage || options.viewerClerkId === row.ownerClerkId,
      ),
      compatibleButtonId: null,
      compatibleButtonName: null,
      collectionIsPrivate: row.collectionIsPrivate,
      collectionId: row.collectionId,
      collectionItemId: row.collectionItemId,
      installedPenPartCollectionItemIds: [],
      customizedPenPartCollectionItemIds: [],
      installedPenActuations: [],
      collectionName: row.collectionName,
      displayName: row.displayName,
      description: row.descriptionOverride ?? row.productDescription,
      descriptionOverride: row.descriptionOverride,
      finishOption: row.finishOptionId
        ? (finishOptions.get(row.finishOptionId) ?? null)
        : null,
      effectiveSliderSetup: null,
      imageCount: 0,
      images: [],
      includedInsert: null,
      includedPlate: null,
      isPrivate: row.isPrivate,
      savedIsPrivate: row.savedIsPrivate,
      isAdminPrivate:
        row.isPrivate &&
        row.privatedByClerkId !== null &&
        row.privatedByClerkId !== row.ownerClerkId,
      installedButtonId: installedButtonUnavailable
        ? null
        : row.installedButtonId,
      installedButtonUnavailable,
      installedInsertId: installedInsertUnavailable
        ? null
        : row.installedInsertId,
      installedInsertUnavailable,
      installedOnSliderId: row.installedOnSliderId,
      installedPlateId: installedPlateUnavailable ? null : row.installedPlateId,
      installedPlateUnavailable,
      installedRefillOfferingId: row.installedRefillOfferingId,
      installedRefillProductId: row.installedRefillProductId,
      privacyInheritedFromItemId: row.privacyInheritedFromItemId,
      magnetConfiguration: row.magnetConfiguration,
      isOwner: options.viewerClerkId === row.ownerClerkId,
      makerId: row.makerId,
      makerName: row.makerName,
      makerSlug: row.makerSlug,
      makerUrl: row.makerUrl,
      materials: materialsByItem.get(row.collectionItemId) ?? [],
      name: row.name,
      ownerClerkId: row.ownerClerkId,
      ownerImageUrl:
        options.publicOnly && !row.ownerIsProfilePublic
          ? null
          : row.ownerImageUrl,
      ownerIsProfilePublic: row.ownerIsProfilePublic ?? false,
      ownerUsername:
        options.publicOnly && !row.ownerIsProfilePublic
          ? null
          : row.ownerUsername,
      ownerUserId: row.ownerUserId,
      ownershipPeriods: [],
      productId: row.productId,
      productSlug: row.productSlug,
      productTypeId: row.productTypeId,
      productTypeName: row.productTypeName,
      productTypeSlug: row.productTypeSlug
        ? catalogProductType(row.productTypeSlug)
        : row.spinnerId
          ? "spinner"
          : "spinner-button",
      serialNumber: row.serialNumber,
      productImages: [],
      sourceProductFinishOptionId: row.sourceProductFinishOptionId,
    };
  });
  await loadFountainPenItems(db, items);
  await loadCollectionImages(
    db,
    items,
    options.viewerClerkId,
    options.includePrivate,
  );
  if (items.length) {
    const itemIds = items.map(({ collectionItemId }) => collectionItemId);
    const assignments = await db
      .select()
      .from(schema.collectionItemStatus)
      .where(inArray(schema.collectionItemStatus.collectionItemId, itemIds))
      .orderBy(asc(schema.collectionItemStatus.status));
    for (const item of items) {
      const publiclyVisible = visibleRows.find(
        (row) => row.collectionItemId === item.collectionItemId,
      )?.metadataPubliclyVisible;
      item.metadata = { statuses: { public: [], private: [] } };
      for (const assignment of assignments) {
        if (assignment.collectionItemId !== item.collectionItemId) continue;
        if (item.isOwner || (publiclyVisible && assignment.isPublic)) {
          item.metadata.statuses[
            assignment.isPublic ? "public" : "private"
          ].push(assignment.status);
        }
      }
    }

    const [installedParts, ownershipPeriods] = await Promise.all([
      db
        .select({
          actuatedMechanismCollectionItemId:
            schema.collectionItemInstalledPenPart
              .actuatedMechanismCollectionItemId,
          actuationRequiresCustomization:
            schema.collectionItemInstalledPenPart
              .actuationRequiresCustomization,
          requiresCustomization:
            schema.collectionItemInstalledPenPart.requiresCustomization,
          partCollectionItemId:
            schema.collectionItemInstalledPenPart.partCollectionItemId,
          penCollectionItemId:
            schema.collectionItemInstalledPenPart.penCollectionItemId,
        })
        .from(schema.collectionItemInstalledPenPart)
        .where(
          inArray(
            schema.collectionItemInstalledPenPart.penCollectionItemId,
            itemIds,
          ),
        ),
      db
        .select()
        .from(schema.collectionItemOwnershipPeriod)
        .where(
          inArray(
            schema.collectionItemOwnershipPeriod.collectionItemId,
            itemIds,
          ),
        )
        .orderBy(
          asc(schema.collectionItemOwnershipPeriod.effectiveStartDate),
          asc(schema.collectionItemOwnershipPeriod.id),
        ),
    ]);
    const rolesByProduct = await loadPenPartRoles(
      db,
      items.map(({ productId }) => productId),
    );
    for (const item of items) {
      if (Object.hasOwn(penPartInterchangeabilityKeys, item.productTypeSlug))
        item.penPartRoles = getPenPartRoles({
          ...item,
          penPartRoles: rolesByProduct.get(item.productId),
        });
    }
    const itemsById = new Map(
      items.map((item) => [item.collectionItemId, item]),
    );
    for (const installedPart of installedParts) {
      if (installedPart.actuatedMechanismCollectionItemId !== null)
        itemsById
          .get(installedPart.penCollectionItemId)
          ?.installedPenActuations?.push({
            actuatorCollectionItemId: installedPart.partCollectionItemId,
            mechanismCollectionItemId:
              installedPart.actuatedMechanismCollectionItemId,
            requiresCustomization: installedPart.actuationRequiresCustomization,
          });
      if (installedPart.requiresCustomization)
        itemsById
          .get(installedPart.penCollectionItemId)
          ?.customizedPenPartCollectionItemIds?.push(
            installedPart.partCollectionItemId,
          );
      itemsById
        .get(installedPart.penCollectionItemId)
        ?.installedPenPartCollectionItemIds?.push(
          installedPart.partCollectionItemId,
        );
    }
    for (const period of ownershipPeriods) {
      const item = itemsById.get(period.collectionItemId);
      if (!item) continue;
      const publiclyVisible = visibleRows.find(
        (row) => row.collectionItemId === item.collectionItemId,
      )?.metadataPubliclyVisible;
      const pricePaid =
        period.pricePaidMinor !== null &&
        period.pricePaidCurrencyCode !== null &&
        (item.isOwner || (publiclyVisible && period.pricePaidIsPublic))
          ? {
              amountMinor: period.pricePaidMinor,
              currencyCode: period.pricePaidCurrencyCode,
              isPublic: period.pricePaidIsPublic,
            }
          : undefined;
      const priceSold =
        item.isOwner &&
        period.priceSoldMinor !== null &&
        period.priceSoldCurrencyCode !== null
          ? {
              amountMinor: period.priceSoldMinor,
              currencyCode: period.priceSoldCurrencyCode,
            }
          : undefined;
      if (item.metadata) {
        item.metadata.pricePaid = pricePaid;
        item.metadata.priceSold = priceSold;
      }
      if (
        !options.viewerCanManage &&
        item.ownerClerkId !== options.viewerClerkId
      ) {
        continue;
      }
      item.ownershipPeriods?.push({
        ...(item.isOwner && pricePaid ? { pricePaid } : {}),
        ...(item.isOwner && priceSold ? { priceSold } : {}),
        effectiveEndDate: period.effectiveEndDate,
        effectiveStartDate: period.effectiveStartDate,
        endedRecordedAt: period.endedRecordedAt,
        entryReason: period.entryReason,
        exitReason: period.exitReason,
        id: period.id,
        startDateImputed: period.startDateImputed,
        startedRecordedAt: period.startedRecordedAt,
        updatedAt: period.updatedAt,
      });
    }
    const notes = await db
      .select()
      .from(schema.collectionItemNote)
      .where(inArray(schema.collectionItemNote.collectionItemId, itemIds))
      .orderBy(
        desc(schema.collectionItemNote.isPublic),
        asc(schema.collectionItemNote.position),
        asc(schema.collectionItemNote.id),
      );
    const publiclyVisibleItems = new Set(
      visibleRows
        .filter((row) => row.metadataPubliclyVisible)
        .map((row) => row.collectionItemId),
    );
    for (const item of items) if (item.metadata) item.metadata.notes = [];
    for (const note of notes) {
      const item = itemsById.get(note.collectionItemId);
      if (
        !item?.metadata ||
        (!item.isOwner &&
          (!publiclyVisibleItems.has(item.collectionItemId) || !note.isPublic))
      )
        continue;
      item.metadata.notes?.push({
        id: note.id,
        name: note.name,
        content: note.content,
        isPublic: note.isPublic,
        position: note.position,
      });
    }
    const viewer = options.viewerClerkId
      ? {
          clerkId: options.viewerClerkId,
          role: options.viewerCanManage
            ? ("admin" as const)
            : ("user" as const),
        }
      : undefined;
    const productIds = new Set(items.map((item) => item.productId));
    for (const row of visibleRows)
      if (row.installedInsertProductId)
        productIds.add(row.installedInsertProductId);
    const products = await queryProducts(db, undefined, undefined, viewer, [
      ...productIds,
    ]);
    const productsById = new Map(
      products.map((product) => [product.id, product]),
    );
    const rowsById = new Map(
      visibleRows.map((row) => [row.collectionItemId, row]),
    );
    for (const item of items) {
      const row = rowsById.get(item.collectionItemId);
      const product = productsById.get(item.productId);
      item.compatibleButtonId = product?.compatibleButtonId ?? null;
      item.compatibleButtonName = product?.compatibleButtonName ?? null;
      item.includedInsert = product?.includedInsert ?? null;
      item.includedPlate = product?.includedPlate ?? null;
      if (item.productTypeSlug !== "slider") continue;
      const installedInsert = row?.installedInsertProductId
        ? productsById.get(row.installedInsertProductId)
        : null;
      item.effectiveSliderSetup = resolveEffectiveSliderSetup({
        bodyMagnetLayout: product?.includedInsert
          ? null
          : (product?.magnetLayout ?? null),
        includedInsertMagnetLayout: product?.includedInsert
          ? (product.magnetLayout ?? null)
          : null,
        installedInsertMagnetLayout: installedInsert?.magnetLayout ?? null,
        magnetConfiguration: item.magnetConfiguration,
      });
    }
  }
  return items;
}

/**
 * Projects only the fields consumed by status charts and their item results.
 * @param items - Owner-scoped items or anonymous items filtered by the Sold-aware public predicate.
 * @param onlyPublic - Whether the query already enforced anonymous visibility and latest Sold eligibility.
 * @returns Applicable deduplicated status assignments without unrelated metadata.
 */
function statusTrendItems(
  items: Array<
    UserCollectionItem & {
      /** Current ownership state. */ currentlyOwned: boolean;
    }
  >,
  onlyPublic: boolean,
): CollectionItemStatusTrendItem[] {
  return items.flatMap((item): CollectionItemStatusTrendItem[] => {
    const statuses = [
      ...new Set([
        ...(item.metadata?.statuses.public ?? []),
        ...(onlyPublic ? [] : (item.metadata?.statuses.private ?? [])),
      ]),
    ];
    const applicable = item.currentlyOwned
      ? statuses.length
        ? statuses
        : ["unstatused" as const]
      : statuses.includes("sold") &&
          (onlyPublic || item.ownershipPeriods?.at(-1)?.exitReason === "sale")
        ? ["sold" as const]
        : [];
    return applicable.length
      ? [
          {
            collectionItemId: item.collectionItemId,
            collectionId: item.collectionId,
            current: item.currentlyOwned,
            name: item.displayName || item.name,
            ownerUserId: item.ownerUserId,
            productId: item.productId,
            statuses: applicable.map(
              (status) =>
                status.replaceAll("_", "-") as CollectionItemStatusSearch,
            ),
          },
        ]
      : [];
  });
}

/**
 * Loads collection images.
 *
 * @param db - Application database.
 * @param items - Items.
 * @param viewerClerkId - Viewer clerk identifier.
 * @param includePrivate - Include private.
 * @rejects When the required catalog data cannot be queried.
 */
async function loadCollectionImages(
  db: Database,
  items: UserCollectionItem[],
  viewerClerkId?: string,
  includePrivate = false,
) {
  if (!items.length) return;
  const itemById = new Map(items.map((item) => [item.collectionItemId, item]));
  const productIds = [...new Set(items.map((item) => item.productId))];
  const [ownImages, productImages] = await Promise.all([
    db
      .select({
        collectionItemId: schema.collectionItemImage.collectionItemId,
        contentType: schema.collectionItemImage.contentType,
        createdAt: schema.collectionItemImage.createdAt,
        deletedAt: schema.collectionItemImage.deletedAt,
        deletedByClerkId: schema.collectionItemImage.deletedByClerkId,
        deletedByRole: schema.collectionItemImage.deletedByRole,
        fileName: schema.collectionItemImage.fileName,
        id: schema.collectionItemImage.id,
        objectPath: schema.collectionItemImage.objectPath,
        position: schema.collectionItemImage.position,
        size: schema.collectionItemImage.size,
        url: schema.collectionItemImage.url,
      })
      .from(schema.collectionItemImage)
      .where(
        inArray(schema.collectionItemImage.collectionItemId, [
          ...itemById.keys(),
        ]),
      )
      .orderBy(
        asc(schema.collectionItemImage.position),
        asc(schema.collectionItemImage.id),
      ),
    db
      .select({
        contentType: schema.productImage.contentType,
        createdAt: schema.productImage.createdAt,
        deletedAt: schema.productImage.deletedAt,
        deletedByClerkId: schema.productImage.deletedByClerkId,
        deletedByRole: schema.productImage.deletedByRole,
        fileName: schema.productImage.fileName,
        id: schema.productImage.id,
        isPrivate: schema.product.isPrivate,
        ownerClerkId: schema.product.ownerClerkId,
        objectPath: schema.productImage.objectPath,
        position: schema.productImage.position,
        productId: schema.productImage.productId,
        size: schema.productImage.size,
        url: schema.productImage.url,
      })
      .from(schema.productImage)
      .innerJoin(
        schema.product,
        eq(schema.productImage.productId, schema.product.id),
      )
      .where(inArray(schema.productImage.productId, productIds))
      .orderBy(asc(schema.productImage.position), asc(schema.productImage.id)),
  ]);
  for (const row of ownImages) {
    const item = itemById.get(row.collectionItemId);
    if (!item) continue;
    const ownerCanSee = viewerClerkId === item.ownerClerkId;
    if (
      row.deletedAt &&
      !includePrivate &&
      (!ownerCanSee || row.deletedByRole === "admin")
    )
      continue;
    if (!row.deletedAt) item.imageCount += 1;
    item.images.push(toCatalogImage(row));
  }
  for (const row of productImages) {
    if (row.deletedAt) continue;
    if (row.isPrivate && !includePrivate && row.ownerClerkId !== viewerClerkId)
      continue;
    for (const item of items) {
      if (item.productId !== row.productId) continue;
      item.productImages.push(toCatalogImage(row));
      item.imageCount += 1;
    }
  }
}

/**
 * Maps a stored image row to its catalog representation.
 *
 * @param row - Row.
 * @returns Catalog image representation.
 */
/**
 * Loads name-sorted maker profiles with ordered image metadata.
 *
 * @param db - Application database.
 * @param includeDeleted - Whether archived images are included.
 * @param makerId - Optional maker identifier filter.
 * @returns Matching maker profiles.
 * @rejects When maker or image queries fail.
 */
async function queryMakerProfiles(
  db: Pick<Database, "select">,
  includeDeleted: boolean,
  makerId?: number,
): Promise<CatalogMaker[]> {
  const makers = await db
    .select(makerProfileColumns)
    .from(schema.maker)
    .where(makerId === undefined ? undefined : eq(schema.maker.id, makerId))
    .orderBy(asc(schema.maker.name));
  if (!makers.length) return [];
  const images = await db
    .select({
      contentType: schema.makerImage.contentType,
      createdAt: schema.makerImage.createdAt,
      deletedAt: schema.makerImage.deletedAt,
      deletedByClerkId: schema.makerImage.deletedByClerkId,
      deletedByRole: schema.makerImage.deletedByRole,
      fileName: schema.makerImage.fileName,
      height: schema.makerImage.height,
      id: schema.makerImage.id,
      kind: schema.makerImage.kind,
      makerId: schema.makerImage.makerId,
      objectPath: schema.makerImage.objectPath,
      position: schema.makerImage.position,
      size: schema.makerImage.size,
      url: schema.makerImage.url,
      width: schema.makerImage.width,
    })
    .from(schema.makerImage)
    .where(
      and(
        inArray(
          schema.makerImage.makerId,
          makers.map(({ id }) => id),
        ),
        includeDeleted ? undefined : isNull(schema.makerImage.deletedAt),
      ),
    )
    .orderBy(asc(schema.makerImage.position), asc(schema.makerImage.id));
  const links = await queryMakerLinks(
    db,
    makers.map(({ id }) => id),
  );
  /**
   * Finds a maker's active logo of one kind.
   *
   * @param makerId - Owning maker.
   * @param kind - Logo kind.
   * @returns The logo, or `null` when the maker has none.
   */
  const logoOf = (
    makerId: number,
    kind: "logo_light" | "logo_dark",
  ): MakerLogo | null => {
    const image = images.find(
      (candidate) =>
        candidate.makerId === makerId &&
        candidate.kind === kind &&
        !candidate.deletedAt,
    );
    return image?.width && image.height
      ? {
          height: image.height,
          objectPath: image.objectPath,
          url: image.url,
          width: image.width,
        }
      : null;
  };
  return makers.map((maker) => ({
    ...toCatalogMakerProfile(maker),
    images: images
      .filter((image) => image.makerId === maker.id && image.kind === "gallery")
      .map(toCatalogImage),
    links: toMakerLinks(links.filter((link) => link.makerId === maker.id)),
    logo: {
      dark: logoOf(maker.id, "logo_dark"),
      light: logoOf(maker.id, "logo_light"),
    },
  }));
}

/**
 * Loads the links of some makers in display order.
 *
 * @param db - Application database or transaction.
 * @param makerIds - Makers to load links for.
 * @returns Link rows with their maker ids.
 * @rejects When the query fails.
 */
async function queryMakerLinks(
  db: Pick<Database, "select">,
  makerIds: readonly number[],
) {
  return await db
    .select({
      kind: schema.makerLink.kind,
      label: schema.makerLink.label,
      makerId: schema.makerLink.makerId,
      url: schema.makerLink.url,
    })
    .from(schema.makerLink)
    .where(inArray(schema.makerLink.makerId, [...makerIds]))
    .orderBy(asc(schema.makerLink.position));
}

/**
 * Drops the maker id from link rows.
 *
 * @param rows - Link rows in display order.
 * @returns The links.
 */
function toMakerLinks(
  rows: readonly (MakerLink & {
    /** Owning maker. */
    makerId: number;
  })[],
): MakerLink[] {
  return rows.map(({ kind, label, url }) => ({ kind, label, url }));
}

/**
 * Replaces a maker's whole link list, keeping the given order.
 *
 * @param tx - Transaction that also writes the maker.
 * @param makerId - Maker to update.
 * @param links - Validated links in display order.
 * @returns Completion after the write.
 * @rejects When the delete or insert fails.
 */
async function replaceMakerLinks(
  tx: Pick<Database, "delete" | "insert">,
  makerId: number,
  links: readonly MakerLink[],
) {
  await tx
    .delete(schema.makerLink)
    .where(eq(schema.makerLink.makerId, makerId));
  if (links.length)
    await tx
      .insert(schema.makerLink)
      .values(links.map((link, position) => ({ ...link, makerId, position })));
}

/**
 * Validates a submitted link list with the shared rules.
 *
 * @param links - Links from the caller.
 * @returns The trimmed links.
 * @throws With the first problem's translation key when a link is invalid.
 */
function parseMakerLinks(links: readonly MakerLink[]): MakerLink[] {
  const parsed = makerLinksSchema.safeParse(links);
  if (!parsed.success)
    throw new Error(
      parsed.error.issues[0]?.message ?? "web.catalog.error.form",
    );
  return parsed.data;
}

/** Maker columns selected for profile reads, save results and audit snapshots. */
const makerProfileColumns = {
  addressCity: schema.maker.addressCity,
  addressCountryCode: schema.maker.addressCountryCode,
  addressPostalCode: schema.maker.addressPostalCode,
  addressRegion: schema.maker.addressRegion,
  addressStreet: schema.maker.addressStreet,
  description: schema.maker.description,
  id: schema.maker.id,
  latitude: schema.maker.latitude,
  longitude: schema.maker.longitude,
  name: schema.maker.name,
  phone: schema.maker.phone,
  rootUrl: schema.maker.rootUrl,
  slug: schema.maker.slug,
};

/** One maker row as {@link makerProfileColumns} selects it. */
type MakerProfileRow = {
  /** Stored city. */
  addressCity: string | null;
  /** Stored ISO country code. */
  addressCountryCode: string | null;
  /** Stored postal code. */
  addressPostalCode: string | null;
  /** Stored province or state. */
  addressRegion: string | null;
  /** Stored street line. */
  addressStreet: string | null;
  /** Optional Markdown description. */
  description: string | null;
  /** Maker identifier. */
  id: number;
  /** Stored latitude. */
  latitude: number | null;
  /** Stored longitude. */
  longitude: number | null;
  /** Display name. */
  name: string;
  /** Stored E.164 phone number. */
  phone: string | null;
  /** Optional website. */
  rootUrl: string | null;
  /** Public slug. */
  slug: string;
};

/** A maker with no address. */
const emptyMakerAddress: MakerAddress = {
  city: null,
  countryCode: null,
  postalCode: null,
  region: null,
  street: null,
};

/**
 * Reads the stored address fields of a maker row.
 *
 * @param row - Selected maker row.
 * @returns The stored address; every field is `null` when the maker has none.
 */
function storedMakerAddress(row: MakerProfileRow): MakerAddress {
  return {
    city: row.addressCity,
    countryCode: row.addressCountryCode,
    postalCode: row.addressPostalCode,
    region: row.addressRegion,
    street: row.addressStreet,
  };
}

/**
 * Converts a maker row into the profile shape without images.
 *
 * @param row - Selected maker row.
 * @returns Profile fields with the location grouped, or `null` without an address.
 */
function toCatalogMakerProfile(
  row: MakerProfileRow,
): Omit<CatalogMaker, "images" | "links" | "logo"> {
  const { latitude, longitude } = row;
  const address = storedMakerAddress(row);
  return {
    description: row.description,
    id: row.id,
    location:
      address.countryCode !== null && latitude !== null && longitude !== null
        ? { ...address, countryCode: address.countryCode, latitude, longitude }
        : null,
    name: row.name,
    phone: toMakerPhone(row.phone),
    rootUrl: row.rootUrl,
    slug: row.slug,
  };
}

/**
 * Builds the location columns of a maker write; they are always written together.
 *
 * @param address - Address to store; all-blank clears the location.
 * @param pin - Looked-up place, or `null` for a cleared address.
 * @returns Column values for an insert or update.
 */
function makerLocationColumns(
  address: MakerAddress,
  pin: GeocodeResult | null,
) {
  return {
    addressCity: address.city,
    addressCountryCode: address.countryCode,
    addressPostalCode: address.postalCode,
    addressRegion: address.region,
    addressStreet: address.street,
    latitude: pin?.latitude ?? null,
    longitude: pin?.longitude ?? null,
  };
}

/**
 * Rounds a maker's coordinates to 2 decimals for public output.
 *
 * @template T - Maker shape.
 * @param maker - Maker read with full-precision coordinates.
 * @returns The maker with rounded coordinates.
 */
function toPublicMaker<T extends Pick<CatalogMaker, "location">>(maker: T): T {
  return { ...maker, location: toPublicMakerLocation(maker.location) };
}

/**
 * Converts a selected image row into the shared catalog image shape.
 *
 * @param row - Selected image metadata.
 * @returns Shared catalog image metadata.
 */
function toCatalogImage(row: {
  /**
   * Content type.
   */
  contentType: string;
  /**
   * Created timestamp.
   */
  createdAt: Date;
  /**
   * Deleted timestamp.
   */
  deletedAt: Date | null;
  /**
   * Deleted by Clerk user identifier.
   */
  deletedByClerkId: string | null;
  /**
   * Deleted by role.
   */
  deletedByRole: "admin" | "owner" | null;
  /**
   * File name.
   */
  fileName: string;
  /**
   * Database identifier.
   */
  id: number;
  /**
   * Object path.
   */
  objectPath: string;
  /**
   * Display order position.
   */
  position: number;
  /**
   * File size in bytes.
   */
  size: number;
  /**
   * Public image URL.
   */
  url: string;
}): CatalogImage {
  // Copy named fields so extra selected columns, such as owner Clerk IDs, never pass through.
  return {
    contentType: row.contentType,
    createdAt: row.createdAt,
    deletedAt: row.deletedAt,
    deletedByClerkId: row.deletedByClerkId,
    deletedByRole: row.deletedByRole,
    fileName: row.fileName,
    id: row.id,
    objectPath: row.objectPath,
    position: row.position,
    size: row.size,
    url: row.url,
  };
}

/**
 * Normalizes editable material content at the service boundary.
 *
 * @param input - Untrusted name and optional Markdown description.
 * @returns Trimmed values safe to persist.
 * @throws When the name is blank or the description exceeds 5,000 characters.
 */
function normalizeMaterialWrite(input: {
  /** Optional Markdown description. */
  description?: string | null;
  /** Material display name. */
  name: string;
}) {
  const name = input.name.trim();
  const description = input.description?.trim() || null;
  if (!name) throw new Error("Material name is required.");
  if (description && description.length > 5000)
    throw new Error("Material description is too long.");
  return { description, name };
}

/**
 * Validates the generated material slug under a transaction lock.
 *
 * @param db - Transaction used to serialize and inspect slug allocation.
 * @param name - Material display name.
 * @param excludeId - Existing row allowed to retain its slug.
 * @returns Stable unique slug without numeric suffixes.
 * @rejects When the name cannot form a slug or database access fails.
 */
async function nextMaterialSlug(
  db: Pick<Database, "execute" | "select">,
  name: string,
  excludeId?: number,
) {
  const base = slugify(name);
  if (!base) throw new Error("Material name is invalid.");
  await db.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('material-slug-allocation', 0))`,
  );
  const rows = await db
    .select({ id: schema.material.id, slug: schema.material.slug })
    .from(schema.material);
  if (rows.some(({ id, slug }) => id !== excludeId && slug === base))
    throw new Error("web.materials.validation.slugCollision");
  return base;
}

/**
 * Loads canonical specifics, optionally limited to one parent.
 *
 * @param db - Database or transaction used for the query.
 * @param materialId - Optional general material filter.
 * @returns Canonical specifics ordered by display name and identifier.
 * @rejects When the database query fails.
 */
async function queryMaterialSpecifics(
  db: Pick<Database, "select">,
  materialId?: number,
) {
  return await db
    .select({
      id: schema.materialSpecific.id,
      materialId: schema.materialSpecific.materialId,
      name: schema.materialSpecific.name,
      slug: schema.materialSpecific.slug,
      description: schema.materialSpecific.description,
    })
    .from(schema.materialSpecific)
    .where(
      materialId === undefined
        ? undefined
        : eq(schema.materialSpecific.materialId, materialId),
    )
    .orderBy(
      asc(schema.materialSpecific.name),
      asc(schema.materialSpecific.id),
    );
}

/**
 * Lists material images in stable display order, including soft-deleted rows.
 *
 * @param db - Database or transaction used for the query.
 * @param materialId - Material whose images are returned.
 * @returns Stored image metadata in display order.
 * @rejects When image lookup fails.
 */
async function queryMaterialImages(
  db: Pick<Database, "select">,
  materialId: number,
) {
  return await db
    .select({
      contentType: schema.materialImage.contentType,
      createdAt: schema.materialImage.createdAt,
      deletedAt: schema.materialImage.deletedAt,
      deletedByClerkId: schema.materialImage.deletedByClerkId,
      deletedByRole: schema.materialImage.deletedByRole,
      fileName: schema.materialImage.fileName,
      id: schema.materialImage.id,
      materialSpecificId: schema.materialImage.materialSpecificId,
      objectPath: schema.materialImage.objectPath,
      position: schema.materialImage.position,
      size: schema.materialImage.size,
      url: schema.materialImage.url,
    })
    .from(schema.materialImage)
    .where(eq(schema.materialImage.materialId, materialId))
    .orderBy(asc(schema.materialImage.position), asc(schema.materialImage.id));
}

/**
 * Loads material administration rows without changing lightweight public lookup queries.
 *
 * @param db - Database used for material lookup.
 * @param materialId - Optional material identifier filter.
 * @returns Name-sorted material content rows.
 * @rejects When material lookup fails.
 */
async function queryAdminMaterialRows(db: Database, materialId?: number) {
  return await db
    .select({
      description: schema.material.description,
      id: schema.material.id,
      name: schema.material.name,
      slug: schema.material.slug,
    })
    .from(schema.material)
    .where(
      materialId === undefined ? undefined : eq(schema.material.id, materialId),
    )
    .orderBy(asc(schema.material.name));
}

/**
 * Loads public material cards with independently computed product and item counts.
 *
 * Collection counts use the item's direct material snapshot and require the item,
 * collection, and source product all to be public. Sold items are excluded.
 *
 * @param db - Database used for material lookup.
 * @param materialId - Optional material identifier filter.
 * @returns Name-sorted public material summaries.
 * @rejects When material, image, product, or collection queries fail.
 */
async function queryPublicMaterialSummaries(db: Database, materialId?: number) {
  const materials = await db
    .select({
      id: schema.material.id,
      name: schema.material.name,
      slug: schema.material.slug,
    })
    .from(schema.material)
    .where(
      materialId === undefined ? undefined : eq(schema.material.id, materialId),
    )
    .orderBy(asc(schema.material.name));
  if (!materials.length) return [];
  const materialIds = materials.map(({ id }) => id);
  const [
    specifics,
    images,
    generalProductCounts,
    productCounts,
    collectionItemCounts,
  ] = await Promise.all([
    queryMaterialSpecifics(db, materialId),
    db
      .select({
        contentType: schema.materialImage.contentType,
        createdAt: schema.materialImage.createdAt,
        deletedAt: schema.materialImage.deletedAt,
        deletedByClerkId: schema.materialImage.deletedByClerkId,
        deletedByRole: schema.materialImage.deletedByRole,
        fileName: schema.materialImage.fileName,
        id: schema.materialImage.id,
        materialSpecificId: schema.materialImage.materialSpecificId,
        materialId: schema.materialImage.materialId,
        objectPath: schema.materialImage.objectPath,
        position: schema.materialImage.position,
        size: schema.materialImage.size,
        url: schema.materialImage.url,
      })
      .from(schema.materialImage)
      .where(
        and(
          inArray(schema.materialImage.materialId, materialIds),
          isNull(schema.materialImage.deletedAt),
        ),
      )
      .orderBy(
        asc(schema.materialImage.position),
        asc(schema.materialImage.id),
      ),
    db
      .select({
        count: countDistinct(schema.productMaterial.productId),
        materialId: schema.productMaterialComponent.materialId,
      })
      .from(schema.productMaterial)
      .innerJoin(
        schema.productMaterialComponent,
        eq(
          schema.productMaterialComponent.productMaterialId,
          schema.productMaterial.id,
        ),
      )
      .innerJoin(
        schema.product,
        eq(schema.productMaterial.productId, schema.product.id),
      )
      .where(
        and(
          inArray(schema.productMaterialComponent.materialId, materialIds),
          eq(schema.product.approvalStatus, "approved"),
          eq(schema.product.isPrivate, false),
        ),
      )
      .groupBy(schema.productMaterialComponent.materialId),
    db
      .select({
        count: countDistinct(schema.productMaterial.productId),
        materialId: schema.productMaterialComponent.materialId,
        materialSpecificId: schema.productMaterialComponent.materialSpecificId,
      })
      .from(schema.productMaterial)
      .innerJoin(
        schema.productMaterialComponent,
        eq(
          schema.productMaterialComponent.productMaterialId,
          schema.productMaterial.id,
        ),
      )
      .innerJoin(
        schema.product,
        eq(schema.productMaterial.productId, schema.product.id),
      )
      .where(
        and(
          inArray(schema.productMaterialComponent.materialId, materialIds),
          eq(schema.product.approvalStatus, "approved"),
          eq(schema.product.isPrivate, false),
        ),
      )
      .groupBy(
        schema.productMaterialComponent.materialId,
        schema.productMaterialComponent.materialSpecificId,
      ),
    db
      .select({
        count: countDistinct(schema.collectionItem.id),
        materialId: schema.collectionItemMaterial.materialId,
        materialSpecificId: schema.collectionItemMaterial.materialSpecificId,
      })
      .from(schema.collectionItem)
      .innerJoin(
        schema.collectionItemMaterial,
        eq(
          schema.collectionItemMaterial.collectionItemId,
          schema.collectionItem.id,
        ),
      )
      .innerJoin(schema.user, eq(schema.collectionItem.ownerId, schema.user.id))
      .innerJoin(
        schema.userCollection,
        eq(schema.collectionItem.collectionId, schema.userCollection.id),
      )
      .leftJoin(
        schema.collectionDetailSpinner,
        eq(schema.collectionItem.id, schema.collectionDetailSpinner.id),
      )
      .leftJoin(
        schema.collectionDetailSpinnerButton,
        eq(schema.collectionItem.id, schema.collectionDetailSpinnerButton.id),
      )
      .leftJoin(
        schema.collectionDetailSlider,
        eq(schema.collectionItem.id, schema.collectionDetailSlider.id),
      )
      .leftJoin(
        schema.collectionDetailSliderPlate,
        eq(schema.collectionItem.id, schema.collectionDetailSliderPlate.id),
      )
      .leftJoin(
        schema.collectionDetailSliderInsert,
        eq(schema.collectionItem.id, schema.collectionDetailSliderInsert.id),
      )
      .innerJoin(
        schema.product,
        eq(
          schema.product.id,
          sql`collection_catalog_product(${schema.collectionItem.id})`,
        ),
      )
      .where(
        and(
          inArray(schema.collectionItemMaterial.materialId, materialIds),
          publicCollectionItemCondition(),
        ),
      )
      .groupBy(
        schema.collectionItemMaterial.materialId,
        schema.collectionItemMaterial.materialSpecificId,
      ),
  ]);
  const productCountByMaterial = new Map(
    generalProductCounts.map(({ materialId, count }) => [
      materialId,
      Number(count),
    ]),
  );
  const specificSummaries = specifics.map((specific) => ({
    ...specific,
    collectionItemCount: Number(
      collectionItemCounts.find(
        ({ materialSpecificId }) => materialSpecificId === specific.id,
      )?.count ?? 0,
    ),
    productCount: Number(
      productCounts.find(
        ({ materialSpecificId }) => materialSpecificId === specific.id,
      )?.count ?? 0,
    ),
    leadImage:
      images.find(
        ({ materialSpecificId }) => materialSpecificId === specific.id,
      ) ?? null,
  }));
  return materials.map((material) => {
    const children = specificSummaries.filter(
      ({ materialId }) => materialId === material.id,
    );
    const fallback = [...children]
      .sort(
        (a, b) =>
          b.productCount - a.productCount || a.name.localeCompare(b.name),
      )
      .find(({ leadImage }) => leadImage !== null);
    return {
      ...material,
      collectionItemCount: collectionItemCounts
        .filter(({ materialId }) => materialId === material.id)
        .reduce((total, { count }) => total + Number(count), 0),
      leadImage:
        images.find(
          ({ materialId, materialSpecificId }) =>
            materialId === material.id && materialSpecificId === null,
        ) ??
        fallback?.leadImage ??
        null,
      productCount: productCountByMaterial.get(material.id) ?? 0,
      specifics: children,
    };
  });
}

/**
 * Builds privacy and moderation fields for a visibility update.
 *
 * @param input - Visibility, actor ownership, moderation state, and reason.
 * @returns Visibility, ownership, and moderation fields to persist.
 */
function privacyUpdate(input: {
  /**
   * Actor Clerk user identifier.
   */
  actorClerkId: string;
  /**
   * Actor is moderating.
   */
  actorIsModerating: boolean;
  /**
   * Whether the record is private.
   */
  isPrivate: boolean;
  /**
   * Administrative reason for the operation.
   */
  reason?: string;
  /** Whether this visibility change also represents a meaningful content update. */
  touchUpdatedAt?: boolean;
}) {
  return input.isPrivate
    ? {
        isPrivate: true,
        privateReason: input.actorIsModerating ? input.reason?.trim() : "",
        privatedAt: new Date(),
        privatedByClerkId: input.actorClerkId,
        ...(input.touchUpdatedAt === false ? {} : { updatedAt: new Date() }),
      }
    : {
        isPrivate: false,
        privateReason: null,
        privatedAt: null,
        privatedByClerkId: null,
        ...(input.touchUpdatedAt === false ? {} : { updatedAt: new Date() }),
      };
}

/**
 * Soft-deletes catalog image.
 *
 * @param db - Application database.
 * @param input - Actor, image identifier, and image target type.
 * @returns `true` after deletion, or `false` when the image was already deleted.
 * @rejects When authorization or a database query or update fails.
 */
async function softDeleteCatalogImage(
  db: Pick<Database, "select" | "update">,
  input: {
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /**
     * Image identifier.
     */
    imageId: number;
    /**
     * Target type.
     */
    targetType: CatalogImageTargetType;
  },
) {
  const deletedAt = new Date();
  if (input.targetType === "material") {
    if (!hasPermission(input.actor, "products.manage"))
      throw new Error("Image does not exist.");
    const [image] = await db
      .select({ deletedAt: schema.materialImage.deletedAt })
      .from(schema.materialImage)
      .where(eq(schema.materialImage.id, input.imageId))
      .limit(1);
    if (!image) throw new Error("Image does not exist.");
    if (image.deletedAt) return false;
    await db
      .update(schema.materialImage)
      .set({
        deletedAt,
        deletedByClerkId: input.actor.clerkId,
        deletedByRole: "admin",
      })
      .where(eq(schema.materialImage.id, input.imageId));
    return true;
  }
  if (input.targetType === "maker") {
    if (!hasPermission(input.actor, "products.manage"))
      throw new Error("Image does not exist.");
    const [image] = await db
      .select({ deletedAt: schema.makerImage.deletedAt })
      .from(schema.makerImage)
      .where(eq(schema.makerImage.id, input.imageId))
      .limit(1);
    if (!image) throw new Error("Image does not exist.");
    if (image.deletedAt) return false;
    await db
      .update(schema.makerImage)
      .set({
        deletedAt,
        deletedByClerkId: input.actor.clerkId,
        deletedByRole: "admin",
      })
      .where(eq(schema.makerImage.id, input.imageId));
    return true;
  }
  if (input.targetType === "product") {
    const canManage = hasPermission(input.actor, "products.manage");
    const [image] = await db
      .select({
        deletedAt: schema.productImage.deletedAt,
        ownerClerkId: schema.product.ownerClerkId,
        productId: schema.product.id,
      })
      .from(schema.productImage)
      .innerJoin(
        schema.product,
        eq(schema.productImage.productId, schema.product.id),
      )
      .where(eq(schema.productImage.id, input.imageId))
      .limit(1);
    if (!image || (image.ownerClerkId !== input.actor.clerkId && !canManage))
      throw new Error("Image does not exist.");
    if (image.deletedAt) return false;
    const actorIsModerating =
      canManage && image.ownerClerkId !== input.actor.clerkId;
    await db
      .update(schema.productImage)
      .set({
        deletedAt,
        deletedByClerkId: input.actor.clerkId,
        deletedByRole: actorIsModerating ? "admin" : "owner",
      })
      .where(eq(schema.productImage.id, input.imageId));
    await db
      .update(schema.product)
      .set({ updatedAt: deletedAt })
      .where(eq(schema.product.id, image.productId));
    return true;
  }
  const [image] = await db
    .select({
      deletedAt: schema.collectionItemImage.deletedAt,
      ownerClerkId: schema.user.clerkId,
    })
    .from(schema.collectionItemImage)
    .innerJoin(
      schema.collectionItem,
      eq(schema.collectionItemImage.collectionItemId, schema.collectionItem.id),
    )
    .innerJoin(schema.user, eq(schema.collectionItem.ownerId, schema.user.id))
    .where(eq(schema.collectionItemImage.id, input.imageId))
    .limit(1);
  const canManage = hasPermission(input.actor, "collections.manage");
  if (!image || (image.ownerClerkId !== input.actor.clerkId && !canManage))
    throw new Error("Image does not exist.");
  if (image.deletedAt) return false;
  const actorIsModerating =
    canManage && image.ownerClerkId !== input.actor.clerkId;
  await db
    .update(schema.collectionItemImage)
    .set({
      deletedAt,
      deletedByClerkId: input.actor.clerkId,
      deletedByRole: actorIsModerating ? "admin" : "owner",
    })
    .where(eq(schema.collectionItemImage.id, input.imageId));
  return true;
}

/**
 * Restores catalog image.
 *
 * @param db - Application database.
 * @param input - Actor, image identifier, and image target type.
 * @returns For a maker logo, the ids of the logos it replaced.
 * @rejects When authorization or a database query or update fails.
 */
async function restoreCatalogImage(
  db: Pick<Database, "select" | "update">,
  input: {
    /**
     * Authenticated actor.
     */
    actor: Actor;
    /**
     * Image identifier.
     */
    imageId: number;
    /**
     * Target type.
     */
    targetType: CatalogImageTargetType;
  },
) {
  if (input.targetType === "material") {
    if (!hasPermission(input.actor, "products.manage"))
      throw new Error("Image does not exist.");
    const [image] = await db
      .select({ id: schema.materialImage.id })
      .from(schema.materialImage)
      .where(
        and(
          eq(schema.materialImage.id, input.imageId),
          isNotNull(schema.materialImage.deletedAt),
        ),
      )
      .limit(1);
    if (!image) throw new Error("Image does not exist.");
    await db
      .update(schema.materialImage)
      .set({ deletedAt: null, deletedByClerkId: null, deletedByRole: null })
      .where(eq(schema.materialImage.id, input.imageId));
    return;
  }
  if (input.targetType === "maker") {
    const [image] = await db
      .select({
        deletedByClerkId: schema.makerImage.deletedByClerkId,
        deletedByRole: schema.makerImage.deletedByRole,
        kind: schema.makerImage.kind,
        makerId: schema.makerImage.makerId,
        ownerClerkId: sql<string | null>`null`,
      })
      .from(schema.makerImage)
      .where(
        and(
          eq(schema.makerImage.id, input.imageId),
          isNotNull(schema.makerImage.deletedAt),
        ),
      )
      .limit(1);
    assertCanRestoreImage(image, input.actor, "products.manage");
    // A restored logo replaces its theme's current logo, as an upload does.
    const replaced =
      image && image.kind !== "gallery"
        ? await db
            .update(schema.makerImage)
            .set({
              deletedAt: new Date(),
              deletedByClerkId: input.actor.clerkId,
              deletedByRole: "admin",
            })
            .where(
              and(
                eq(schema.makerImage.makerId, image.makerId),
                eq(schema.makerImage.kind, image.kind),
                isNull(schema.makerImage.deletedAt),
              ),
            )
            .returning({ id: schema.makerImage.id })
        : [];
    await db
      .update(schema.makerImage)
      .set({ deletedAt: null, deletedByClerkId: null, deletedByRole: null })
      .where(eq(schema.makerImage.id, input.imageId));
    return replaced.map(({ id }) => id);
  }
  if (input.targetType === "product") {
    const [image] = await db
      .select({
        deletedByClerkId: schema.productImage.deletedByClerkId,
        deletedByRole: schema.productImage.deletedByRole,
        ownerClerkId: schema.product.ownerClerkId,
        productId: schema.product.id,
      })
      .from(schema.productImage)
      .innerJoin(
        schema.product,
        eq(schema.productImage.productId, schema.product.id),
      )
      .where(
        and(
          eq(schema.productImage.id, input.imageId),
          isNotNull(schema.productImage.deletedAt),
        ),
      )
      .limit(1);
    if (!image) throw new Error("Image does not exist.");
    assertCanRestoreImage(image, input.actor, "products.manage");
    await db
      .update(schema.productImage)
      .set({ deletedAt: null, deletedByClerkId: null, deletedByRole: null })
      .where(eq(schema.productImage.id, input.imageId));
    await db
      .update(schema.product)
      .set({ updatedAt: new Date() })
      .where(eq(schema.product.id, image.productId));
    return;
  }
  const [image] = await db
    .select({
      deletedByClerkId: schema.collectionItemImage.deletedByClerkId,
      deletedByRole: schema.collectionItemImage.deletedByRole,
      ownerClerkId: schema.user.clerkId,
    })
    .from(schema.collectionItemImage)
    .innerJoin(
      schema.collectionItem,
      eq(schema.collectionItemImage.collectionItemId, schema.collectionItem.id),
    )
    .innerJoin(schema.user, eq(schema.collectionItem.ownerId, schema.user.id))
    .where(
      and(
        eq(schema.collectionItemImage.id, input.imageId),
        isNotNull(schema.collectionItemImage.deletedAt),
      ),
    )
    .limit(1);
  assertCanRestoreImage(image, input.actor, "collections.manage");
  await db
    .update(schema.collectionItemImage)
    .set({ deletedAt: null, deletedByClerkId: null, deletedByRole: null })
    .where(eq(schema.collectionItemImage.id, input.imageId));
}

/**
 * Verifies that an actor may restore a deleted image.
 *
 * @param image - Image.
 * @param actor - Authenticated actor.
 * @param permission - Permission.
 * @throws When the image is missing or inaccessible to the actor.
 */
function assertCanRestoreImage(
  image:
    | {
        /**
         * Deleted by Clerk user identifier.
         */
        deletedByClerkId: string | null;
        /**
         * Deleted by role.
         */
        deletedByRole: "admin" | "owner" | null;
        /**
         * Owner Clerk user identifier.
         */
        ownerClerkId: string | null;
      }
    | undefined,
  actor: Actor,
  permission: "products.manage" | "collections.manage",
) {
  const isOwner = image?.ownerClerkId === actor.clerkId;
  const actorIsModerating = hasPermission(actor, permission) && !isOwner;
  if (
    !image ||
    (!actorIsModerating &&
      (!isOwner ||
        image.deletedByRole === "admin" ||
        image.deletedByClerkId !== actor.clerkId))
  ) {
    throw new Error("Image does not exist.");
  }
}

/**
 * Lists catalog image trash.
 *
 * @param db - Application database.
 * @param input - Actor whose visible deleted images should be returned.
 * @returns Matching catalog image trash.
 * @rejects When the required catalog data cannot be queried.
 */
async function listCatalogImageTrash(
  db: Database,
  input: {
    /**
     * Authenticated actor.
     */
    actor: Actor;
  },
): Promise<CatalogImageTrashItem[]> {
  const { actor } = input;
  const [materials, makers, products, collectionItems] = await Promise.all([
    db
      .select({
        contentType: schema.materialImage.contentType,
        createdAt: schema.materialImage.createdAt,
        deletedAt: schema.materialImage.deletedAt,
        deletedByClerkId: schema.materialImage.deletedByClerkId,
        deletedByRole: schema.materialImage.deletedByRole,
        fileName: schema.materialImage.fileName,
        id: schema.materialImage.id,
        materialSpecificId: schema.materialImage.materialSpecificId,
        objectPath: schema.materialImage.objectPath,
        ownerClerkId: sql<string | null>`null`,
        position: schema.materialImage.position,
        size: schema.materialImage.size,
        targetId: schema.material.id,
        targetName: sql<string>`case when ${schema.materialSpecific.name} is null then ${schema.material.name} else ${schema.material.name} || ': ' || ${schema.materialSpecific.name} end`,
        url: schema.materialImage.url,
      })
      .from(schema.materialImage)
      .innerJoin(
        schema.material,
        eq(schema.materialImage.materialId, schema.material.id),
      )
      .leftJoin(
        schema.materialSpecific,
        eq(schema.materialImage.materialSpecificId, schema.materialSpecific.id),
      )
      .where(
        and(
          isNotNull(schema.materialImage.deletedAt),
          hasPermission(actor, "products.manage") ? undefined : sql`false`,
        ),
      ),
    hasPermission(actor, "products.manage")
      ? db
          .select({
            contentType: schema.makerImage.contentType,
            createdAt: schema.makerImage.createdAt,
            deletedAt: schema.makerImage.deletedAt,
            deletedByClerkId: schema.makerImage.deletedByClerkId,
            deletedByRole: schema.makerImage.deletedByRole,
            fileName: schema.makerImage.fileName,
            id: schema.makerImage.id,
            objectPath: schema.makerImage.objectPath,
            ownerClerkId: sql<string | null>`null`,
            position: schema.makerImage.position,
            size: schema.makerImage.size,
            targetId: schema.maker.id,
            targetName: schema.maker.name,
            url: schema.makerImage.url,
          })
          .from(schema.makerImage)
          .innerJoin(
            schema.maker,
            eq(schema.makerImage.makerId, schema.maker.id),
          )
          .where(isNotNull(schema.makerImage.deletedAt))
      : Promise.resolve([]),
    db
      .select({
        contentType: schema.productImage.contentType,
        createdAt: schema.productImage.createdAt,
        deletedAt: schema.productImage.deletedAt,
        deletedByClerkId: schema.productImage.deletedByClerkId,
        deletedByRole: schema.productImage.deletedByRole,
        fileName: schema.productImage.fileName,
        id: schema.productImage.id,
        objectPath: schema.productImage.objectPath,
        ownerClerkId: schema.product.ownerClerkId,
        position: schema.productImage.position,
        size: schema.productImage.size,
        targetId: schema.product.id,
        targetName: schema.product.name,
        url: schema.productImage.url,
      })
      .from(schema.productImage)
      .innerJoin(
        schema.product,
        eq(schema.productImage.productId, schema.product.id),
      )
      .where(
        and(
          isNotNull(schema.productImage.deletedAt),
          hasPermission(actor, "products.manage")
            ? undefined
            : and(
                eq(schema.product.ownerClerkId, actor.clerkId),
                eq(schema.productImage.deletedByRole, "owner"),
                eq(schema.productImage.deletedByClerkId, actor.clerkId),
              ),
        ),
      ),
    db
      .select({
        contentType: schema.collectionItemImage.contentType,
        createdAt: schema.collectionItemImage.createdAt,
        deletedAt: schema.collectionItemImage.deletedAt,
        deletedByClerkId: schema.collectionItemImage.deletedByClerkId,
        deletedByRole: schema.collectionItemImage.deletedByRole,
        fileName: schema.collectionItemImage.fileName,
        id: schema.collectionItemImage.id,
        objectPath: schema.collectionItemImage.objectPath,
        ownerClerkId: schema.user.clerkId,
        position: schema.collectionItemImage.position,
        size: schema.collectionItemImage.size,
        targetId: schema.collectionItem.id,
        targetName: schema.product.name,
        url: schema.collectionItemImage.url,
      })
      .from(schema.collectionItemImage)
      .innerJoin(
        schema.collectionItem,
        eq(
          schema.collectionItemImage.collectionItemId,
          schema.collectionItem.id,
        ),
      )
      .innerJoin(schema.user, eq(schema.collectionItem.ownerId, schema.user.id))
      .leftJoin(
        schema.collectionDetailSpinner,
        eq(schema.collectionItem.id, schema.collectionDetailSpinner.id),
      )
      .leftJoin(
        schema.collectionDetailSpinnerButton,
        eq(schema.collectionItem.id, schema.collectionDetailSpinnerButton.id),
      )
      .innerJoin(
        schema.product,
        eq(
          schema.product.id,
          sql`collection_catalog_product(${schema.collectionItem.id})`,
        ),
      )
      .where(
        and(
          isNotNull(schema.collectionItemImage.deletedAt),
          hasPermission(actor, "collections.manage")
            ? undefined
            : and(
                eq(schema.user.clerkId, actor.clerkId),
                eq(schema.collectionItemImage.deletedByRole, "owner"),
                eq(schema.collectionItemImage.deletedByClerkId, actor.clerkId),
              ),
        ),
      ),
  ]);
  return [
    ...materials.map((image) => ({
      ...image,
      targetType: "material" as const,
    })),
    ...makers.map((image) => ({ ...image, targetType: "maker" as const })),
    ...products.map((image) => ({ ...image, targetType: "product" as const })),
    ...collectionItems.map((image) => ({
      ...image,
      targetType: "collection_item" as const,
    })),
  ].sort(
    (a, b) => (b.deletedAt?.getTime() ?? 0) - (a.deletedAt?.getTime() ?? 0),
  );
}

/**
 * Caller-owned database transaction used for atomic catalog writes.
 */
type CatalogTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Replaces a product's ordered links while retaining unchanged row identity and validity.
 *
 * @param tx - Active catalog transaction.
 * @param productId - Product receiving the replacement links.
 * @param values - Ordered URL values from the write boundary.
 * @rejects When a URL is invalid or duplicated, or persistence fails.
 */
async function replaceProductLinks(
  tx: CatalogTransaction,
  productId: number,
  values: string[],
) {
  const urls = values.flatMap((value) => {
    const url = normalizeOptionalUrl(value);
    return url ? [url] : [];
  });
  if (new Set(urls).size !== urls.length)
    throw new Error("Duplicate product links are not allowed.");
  const existing = await tx
    .select({ id: schema.productLink.id, url: schema.productLink.url })
    .from(schema.productLink)
    .where(eq(schema.productLink.productId, productId));
  const existingByUrl = new Map(existing.map((link) => [link.url, link]));
  const retainedIds = urls.flatMap((url) => {
    const id = existingByUrl.get(url)?.id;
    return id === undefined ? [] : [id];
  });
  await tx
    .delete(schema.productLink)
    .where(
      retainedIds.length
        ? and(
            eq(schema.productLink.productId, productId),
            notInArray(schema.productLink.id, retainedIds),
          )
        : eq(schema.productLink.productId, productId),
    );
  for (const [position, url] of urls.entries()) {
    const link = existingByUrl.get(url);
    if (link)
      await tx
        .update(schema.productLink)
        .set({ position, updatedAt: new Date() })
        .where(eq(schema.productLink.id, link.id));
    else
      await tx.insert(schema.productLink).values({ position, productId, url });
  }
}

/**
 * Captures persisted owned actuation evidence for the item audit.
 * @param tx - Active collection transaction.
 * @param collectionItemId - Owned Pen whose saved pairs are requested.
 * @returns Stable physical pair identities and their saved acknowledgments.
 */
async function installedPenActuationAuditState(
  tx: CatalogTransaction,
  collectionItemId: number,
) {
  return await tx
    .select({
      actuatorCollectionItemId:
        schema.collectionItemInstalledPenPart.partCollectionItemId,
      mechanismCollectionItemId:
        schema.collectionItemInstalledPenPart.actuatedMechanismCollectionItemId,
      requiresCustomization:
        schema.collectionItemInstalledPenPart.actuationRequiresCustomization,
    })
    .from(schema.collectionItemInstalledPenPart)
    .where(
      and(
        eq(
          schema.collectionItemInstalledPenPart.penCollectionItemId,
          collectionItemId,
        ),
        isNotNull(
          schema.collectionItemInstalledPenPart
            .actuatedMechanismCollectionItemId,
        ),
      ),
    )
    .orderBy(asc(schema.collectionItemInstalledPenPart.partCollectionItemId));
}

/**
 * Replaces one owned Pen's installed parts after validating compatibility and ownership.
 *
 * @param tx - Active catalog transaction.
 * @param input - Parent product, owner, destination collection, and installed parts.
 * @returns Completion after installed parts are moved and stored.
 * @rejects When a part is duplicated, incompatible, unavailable, or belongs to another owner.
 */
async function replaceInstalledPenParts(
  tx: CatalogTransaction,
  input: {
    /** Destination collection for installed parts. */
    collectionId: number;
    /** Owned Pen receiving the parts. */
    collectionItemId: number;
    /** Parent owner. */
    ownerId: number;
    /** Catalog Pen product. */
    productId: number;
    /** Replacement owned Pen-part items. */
    partCollectionItemIds: number[];
    /** Particular exceptions explicitly acknowledged by the owner. */
    customizationConfirmedPartCollectionItemIds?: number[];
    /** Complete installed actuation replacement; omission preserves retained pairs. */
    installedPenActuations?: InstalledPenActuationInput[];
  },
): Promise<void> {
  const partIds = [...new Set(input.partCollectionItemIds)];
  if (partIds.length !== input.partCollectionItemIds.length)
    throw new CollectionRuleError(
      "invalid",
      "An installed Pen part may be selected only once.",
    );
  const confirmed = new Set(
    input.customizationConfirmedPartCollectionItemIds ?? [],
  );
  if ([...confirmed].some((id) => !partIds.includes(id)))
    throw new CollectionRuleError(
      "invalid",
      "Customization confirmation must name a selected owned part.",
    );
  const [pen] = await tx
    .select()
    .from(schema.productDetailPen)
    .where(eq(schema.productDetailPen.id, input.productId));
  if (partIds.length && !pen)
    throw new CollectionRuleError(
      "invalid",
      "Only Pens may have installed Pen parts.",
    );
  const compatibleParts = await tx
    .select({ partProductId: schema.penCompatiblePart.partProductId })
    .from(schema.penCompatiblePart)
    .where(eq(schema.penCompatiblePart.penProductId, input.productId));
  const previous = await tx
    .select()
    .from(schema.collectionItemInstalledPenPart)
    .where(
      eq(
        schema.collectionItemInstalledPenPart.penCollectionItemId,
        input.collectionItemId,
      ),
    );
  const parts = partIds.length
    ? await tx
        .select({
          id: schema.collectionItem.id,
          ownerId: schema.collectionItem.ownerId,
          ownerClerkId: schema.user.clerkId,
          isPrivate: schema.collectionItem.isPrivate,
          privatedByClerkId: schema.collectionItem.privatedByClerkId,
          productId: schema.product.id,
          type: schema.productType.slug,
        })
        .from(schema.collectionItem)
        .innerJoin(
          schema.user,
          eq(schema.user.id, schema.collectionItem.ownerId),
        )
        .innerJoin(
          schema.productDetailPenPart,
          eq(
            schema.productDetailPenPart.id,
            sql`collection_catalog_product(${schema.collectionItem.id})`,
          ),
        )
        .innerJoin(
          schema.product,
          eq(schema.product.id, schema.productDetailPenPart.id),
        )
        .innerJoin(
          schema.productType,
          eq(schema.productType.id, schema.product.productTypeId),
        )
        .where(
          and(
            inArray(schema.collectionItem.id, partIds),
            eq(schema.collectionItem.owned, true),
          ),
        )
        .orderBy(asc(schema.product.id))
        .for("update", { of: schema.product })
    : [];
  if (
    parts.length !== partIds.length ||
    parts.some(
      (part) =>
        part.ownerId !== input.ownerId ||
        !(part.type in penPartInterchangeabilityKeys) ||
        (part.isPrivate &&
          part.privatedByClerkId !== null &&
          part.privatedByClerkId !== part.ownerClerkId),
    )
  )
    throw new CollectionRuleError(
      "invalid",
      "Installed Pen parts must be available and owned by you.",
    );
  const occupied = partIds.length
    ? await tx
        .select()
        .from(schema.collectionItemInstalledPenPart)
        .where(
          inArray(
            schema.collectionItemInstalledPenPart.partCollectionItemId,
            partIds,
          ),
        )
    : [];
  if (
    occupied.some((part) => part.penCollectionItemId !== input.collectionItemId)
  )
    throw new CollectionRuleError(
      "invalid",
      "Installed Pen part is unavailable.",
    );
  const compatibleIds = new Set(
    compatibleParts.map(({ partProductId }) => partProductId),
  );
  const rolesByProduct = await loadPenPartRoles(
    tx,
    parts.map(({ productId }) => productId),
  );
  const actuations: InstalledPenActuationInput[] =
    input.installedPenActuations ??
    previous.flatMap((part) =>
      part.actuatedMechanismCollectionItemId !== null &&
      partIds.includes(part.partCollectionItemId) &&
      partIds.includes(part.actuatedMechanismCollectionItemId)
        ? [
            {
              actuatorCollectionItemId: part.partCollectionItemId,
              mechanismCollectionItemId: part.actuatedMechanismCollectionItemId,
            },
          ]
        : [],
    );
  if (
    new Set(
      actuations.map(
        ({ actuatorCollectionItemId }) => actuatorCollectionItemId,
      ),
    ).size !== actuations.length ||
    new Set(
      actuations.map(
        ({ mechanismCollectionItemId }) => mechanismCollectionItemId,
      ),
    ).size !== actuations.length
  )
    throw new CollectionRuleError(
      "invalid",
      "web.pens.installedActuation.invalid",
    );
  const catalogActuations = await loadPenActuation(
    tx,
    parts.map(({ productId }) => productId),
    parts[0] ? { clerkId: parts[0].ownerClerkId, role: "user" } : undefined,
  );
  const installedActuations = new Map<
    number,
    {
      /** Physical mechanism selected for this installed actuator. */
      mechanismCollectionItemId: number;
      /** Retained explicit acknowledgment for an unrecorded pairing. */
      requiresCustomization: boolean;
    }
  >();
  for (const pairing of actuations) {
    const actuator = parts.find(
      ({ id }) => id === pairing.actuatorCollectionItemId,
    );
    const mechanism = parts.find(
      ({ id }) => id === pairing.mechanismCollectionItemId,
    );
    if (
      !actuator ||
      !mechanism ||
      actuator.id === mechanism.id ||
      mechanism.type !== "pen-mechanism" ||
      !getPenPartRoles({
        productTypeSlug: actuator.type,
        penPartRoles: rolesByProduct.get(actuator.productId),
      }).includes("actuator")
    )
      throw new CollectionRuleError(
        "invalid",
        "web.pens.installedActuation.invalid",
      );
    const existing = previous.find(
      (part) =>
        part.partCollectionItemId === actuator.id &&
        part.actuatedMechanismCollectionItemId === mechanism.id,
    );
    const known =
      catalogActuations.forward
        .get(actuator.productId)
        ?.some(({ id }) => id === mechanism.productId) ?? false;
    if (!known && !existing && !pairing.customizationConfirmed)
      throw new CollectionRuleError(
        "invalid",
        "web.pens.installedActuation.confirmationRequired",
      );
    installedActuations.set(actuator.id, {
      mechanismCollectionItemId: mechanism.id,
      requiresCustomization:
        existing?.actuationRequiresCustomization ??
        (!known && Boolean(pairing.customizationConfirmed)),
    });
  }
  const replacements = parts.map((part) => {
    const needsCustomization =
      !compatibleIds.has(part.productId) ||
      penPartNeedsCustomization(
        {
          productTypeSlug: part.type,
          penPartRoles: rolesByProduct.get(part.productId),
        },
        penInterchangeabilityAnswers(pen),
      );
    const existing = previous.find(
      ({ partCollectionItemId }) => partCollectionItemId === part.id,
    );
    if (needsCustomization && !existing && !confirmed.has(part.id))
      throw new CollectionRuleError(
        "invalid",
        "Customization confirmation is required for this owned Pen part.",
      );
    return {
      partCollectionItemId: part.id,
      penCollectionItemId: input.collectionItemId,
      actuatedMechanismCollectionItemId:
        installedActuations.get(part.id)?.mechanismCollectionItemId ?? null,
      actuationRequiresCustomization:
        installedActuations.get(part.id)?.requiresCustomization ?? false,
      requiresCustomization:
        needsCustomization &&
        (confirmed.has(part.id) || (existing?.requiresCustomization ?? false)),
    };
  });
  if (partIds.length)
    await tx
      .update(schema.collectionItem)
      .set({ collectionId: input.collectionId, updatedAt: new Date() })
      .where(inArray(schema.collectionItem.id, partIds));
  await tx
    .delete(schema.collectionItemInstalledPenPart)
    .where(
      eq(
        schema.collectionItemInstalledPenPart.penCollectionItemId,
        input.collectionItemId,
      ),
    );
  if (replacements.length)
    await tx.insert(schema.collectionItemInstalledPenPart).values(replacements);
}

/**
 * Rejects a public assembly operation when an installed component is not
 * independently eligible for public catalog disclosure.
 *
 * Owner-selected privacy is intentionally ignored while the component is
 * installed. Staff moderation, approval, and product visibility remain hard
 * blockers.
 *
 * @param tx - Caller-owned transaction containing the assembly mutation.
 * @param input - Component identifiers and public operation being validated.
 * @returns Completion after all components pass public eligibility checks.
 * @rejects When a component is missing, unavailable, or staff-private.
 */
async function assertAssemblyComponentsMayBePublic(
  tx: CatalogTransaction,
  input: {
    /** Installed collection-item identifiers to validate. */
    componentIds: number[];
    /** Public operation that would disclose the components. */
    operation: "install" | "publish";
  },
) {
  if (!input.componentIds.length) return;
  const components = await tx
    .select({
      approvalStatus: schema.collectionItem.approvalStatus,
      displayName: sql<string>`coalesce(${schema.collectionItem.displayName}, ${schema.product.name})`,
      id: schema.collectionItem.id,
      isPrivate: schema.collectionItem.isPrivate,
      ownerClerkId: schema.user.clerkId,
      privatedByClerkId: schema.collectionItem.privatedByClerkId,
      productApprovalStatus: schema.product.approvalStatus,
      productIsPrivate: schema.product.isPrivate,
      productTypeSlug: schema.productType.slug,
    })
    .from(schema.collectionItem)
    .innerJoin(schema.user, eq(schema.collectionItem.ownerId, schema.user.id))
    .leftJoin(
      schema.collectionDetailSpinnerButton,
      eq(schema.collectionItem.id, schema.collectionDetailSpinnerButton.id),
    )
    .leftJoin(
      schema.collectionDetailSliderPlate,
      eq(schema.collectionItem.id, schema.collectionDetailSliderPlate.id),
    )
    .leftJoin(
      schema.collectionDetailSliderInsert,
      eq(schema.collectionItem.id, schema.collectionDetailSliderInsert.id),
    )
    .leftJoin(
      schema.collectionDetailNib,
      eq(schema.collectionItem.id, schema.collectionDetailNib.id),
    )
    .innerJoin(
      schema.product,
      eq(
        schema.product.id,
        sql`coalesce(${schema.collectionDetailSpinnerButton.productSpinnerButtonId}, ${schema.collectionDetailSliderPlate.productSliderPlateId}, ${schema.collectionDetailSliderInsert.productSliderInsertId}, ${schema.collectionDetailNib.productNibId})`,
      ),
    )
    .innerJoin(
      schema.productType,
      eq(schema.product.productTypeId, schema.productType.id),
    )
    .where(inArray(schema.collectionItem.id, input.componentIds))
    .orderBy(asc(schema.collectionItem.id));
  for (const component of components) {
    const staffForcedPrivate =
      component.isPrivate &&
      component.privatedByClerkId !== null &&
      component.privatedByClerkId !== component.ownerClerkId;
    if (
      staffForcedPrivate ||
      component.approvalStatus !== "approved" ||
      component.productApprovalStatus !== "approved" ||
      component.productIsPrivate
    ) {
      const componentType = component.productTypeSlug;
      if (componentType === "nib")
        throw new CollectionRuleError(
          "invalid",
          "web.fountainPen.unavailableNib",
        );
      if (
        componentType !== "spinner-button" &&
        componentType !== "slider-plate" &&
        componentType !== "slider-insert"
      ) {
        throw new CollectionRuleError(
          "not_found",
          "Installed assembly component does not exist.",
        );
      }
      throw new CollectionAssemblyPrivacyBlockedError({
        blockerName: component.displayName,
        componentType,
        operation: input.operation,
      });
    }
  }
  if (components.length !== new Set(input.componentIds).size) {
    throw new CollectionRuleError(
      "not_found",
      "Installed assembly component does not exist.",
    );
  }
}

/**
 * Rejects disclosure when a fountain pen's owned or default nib is unavailable.
 * @param tx - Caller-owned publication or installation transaction.
 * @param penIds - Owned fountain pens that would be public.
 * @rejects When a nib or its catalog model is unreviewed or staff-private.
 */
async function assertFountainPenNibsMayBePublic(
  tx: CatalogTransaction,
  penIds: number[],
) {
  if (!penIds.length) return;
  const [blocked] = await tx
    .select({ id: schema.collectionDetailFountainPen.id })
    .from(schema.collectionDetailFountainPen)
    .where(
      and(
        inArray(schema.collectionDetailFountainPen.id, penIds),
        sql`not fountain_pen_nib_publicly_available(${schema.collectionDetailFountainPen.id})`,
      ),
    )
    .limit(1);
  if (blocked)
    throw new CollectionRuleError("invalid", "web.fountainPen.unavailableNib");
}

/**
 * Ensures every assembly that a collection publication would expose is safe.
 *
 * @param tx - Caller-owned transaction containing the collection mutation.
 * @param collectionId - Collection whose public assemblies are validated.
 * @returns Completion after all public assemblies pass eligibility checks.
 * @rejects When an installed component is missing, unavailable, or staff-private.
 */
async function assertCollectionAssembliesMayBePublic(
  tx: CatalogTransaction,
  collectionId: number,
) {
  const [spinners, sliders, fountainPens] = await Promise.all([
    tx
      .select({ componentId: schema.collectionDetailSpinner.installedButtonId })
      .from(schema.collectionDetailSpinner)
      .innerJoin(
        schema.collectionItem,
        eq(schema.collectionDetailSpinner.id, schema.collectionItem.id),
      )
      .where(
        and(
          eq(schema.collectionItem.collectionId, collectionId),
          eq(schema.collectionItem.isPrivate, false),
          isNotNull(schema.collectionDetailSpinner.installedButtonId),
        ),
      ),
    tx
      .select({
        installedInsertId: schema.collectionDetailSlider.installedInsertId,
        installedPlateId: schema.collectionDetailSlider.installedPlateId,
      })
      .from(schema.collectionDetailSlider)
      .innerJoin(
        schema.collectionItem,
        eq(schema.collectionDetailSlider.id, schema.collectionItem.id),
      )
      .where(
        and(
          eq(schema.collectionItem.collectionId, collectionId),
          eq(schema.collectionItem.isPrivate, false),
        ),
      ),
    tx
      .select({
        id: schema.collectionDetailFountainPen.id,
        componentId:
          schema.collectionDetailFountainPen.installedNibCollectionItemId,
      })
      .from(schema.collectionDetailFountainPen)
      .innerJoin(
        schema.collectionItem,
        eq(schema.collectionItem.id, schema.collectionDetailFountainPen.id),
      )
      .where(
        and(
          eq(schema.collectionItem.collectionId, collectionId),
          eq(schema.collectionItem.isPrivate, false),
        ),
      ),
  ]);
  await assertFountainPenNibsMayBePublic(
    tx,
    fountainPens.map(({ id }) => id),
  );
  await assertAssemblyComponentsMayBePublic(tx, {
    componentIds: [
      ...spinners.map(({ componentId }) => componentId),
      ...fountainPens.map(({ componentId }) => componentId),
      ...sliders.flatMap(({ installedInsertId, installedPlateId }) => [
        installedPlateId,
        installedInsertId,
      ]),
    ].filter((id): id is number => id !== null),
    operation: "publish",
  });
}

/**
 * Validates a new slider-component installation against current ownership and catalog metadata.
 *
 * @param tx - Caller-owned database transaction.
 * @param input - Slider, owner, component, and expected component type.
 * @returns The validated component item and product identifiers.
 * @rejects When the component is unavailable, installed elsewhere, or unreviewed.
 */
async function validateSliderComponentInstallation(
  tx: CatalogTransaction,
  input: {
    /** Owned component collection-item identifier. */
    collectionItemId: number;
    /** Expected component subtype. */
    componentType: "insert" | "plate";
    /** Owner shared by every assembly member. */
    ownerId: number;
    /** Parent slider collection-item identifier. */
    sliderCollectionItemId: number;
    /** Whether the parent would be publicly visible after installation. */
    parentIsPublic: boolean;
  },
) {
  const componentProductColumn =
    input.componentType === "plate"
      ? schema.collectionDetailSliderPlate.productSliderPlateId
      : schema.collectionDetailSliderInsert.productSliderInsertId;
  const componentTable =
    input.componentType === "plate"
      ? schema.collectionDetailSliderPlate
      : schema.collectionDetailSliderInsert;
  const [component] = await tx
    .select({
      approvalStatus: schema.collectionItem.approvalStatus,
      collectionId: schema.collectionItem.collectionId,
      id: schema.collectionItem.id,
      productApprovalStatus: schema.product.approvalStatus,
      productId: componentProductColumn,
    })
    .from(componentTable)
    .innerJoin(
      schema.collectionItem,
      eq(componentTable.id, schema.collectionItem.id),
    )
    .innerJoin(schema.product, eq(componentProductColumn, schema.product.id))
    .where(
      and(
        eq(componentTable.id, input.collectionItemId),
        eq(schema.collectionItem.ownerId, input.ownerId),
        eq(schema.collectionItem.owned, true),
      ),
    )
    .limit(1);
  if (
    !component ||
    component.approvalStatus === "rejected" ||
    component.productApprovalStatus !== "approved"
  ) {
    throw new CollectionRuleError(
      "not_found",
      `Installed slider ${input.componentType} does not exist.`,
    );
  }
  if (input.parentIsPublic) {
    await assertAssemblyComponentsMayBePublic(tx, {
      componentIds: [component.id],
      operation: "install",
    });
  }

  const [existingInstallation] = await tx
    .select({ id: schema.collectionDetailSlider.id })
    .from(schema.collectionDetailSlider)
    .where(
      and(
        input.componentType === "plate"
          ? eq(
              schema.collectionDetailSlider.installedPlateId,
              input.collectionItemId,
            )
          : eq(
              schema.collectionDetailSlider.installedInsertId,
              input.collectionItemId,
            ),
        sql`${schema.collectionDetailSlider.id} <> ${input.sliderCollectionItemId}`,
      ),
    )
    .limit(1);
  if (existingInstallation) {
    throw new CollectionSliderComponentAlreadyInstalledError();
  }

  return component;
}

/**
 * Resolves the physical magnet layout for an owned slider assembly.
 *
 * @param tx - Caller-owned database transaction.
 * @param input - Slider body, supplied insert, and current installed insert.
 * @returns The installed, supplied, or body-hosted layout in precedence order.
 */
async function sliderMagnetLayoutForAssembly(
  tx: CatalogTransaction,
  input: {
    /** Body-hosted layout, when present. */
    bodyMagnetLayout: SliderMagnetLayout | null;
    /** Exact catalog-supplied insert product, when present. */
    includedInsertProductId: number | null;
    /** Current owned insert collection item, when present. */
    installedInsertId: number | null;
  },
) {
  const productId = input.installedInsertId
    ? (
        await tx
          .select({
            productId:
              schema.collectionDetailSliderInsert.productSliderInsertId,
          })
          .from(schema.collectionDetailSliderInsert)
          .where(
            eq(schema.collectionDetailSliderInsert.id, input.installedInsertId),
          )
          .limit(1)
      )[0]?.productId
    : input.includedInsertProductId;
  if (!productId) return input.bodyMagnetLayout;
  return (
    await tx
      .select({ magnetLayout: schema.productDetailSliderInsert.magnetLayout })
      .from(schema.productDetailSliderInsert)
      .where(eq(schema.productDetailSliderInsert.id, productId))
      .limit(1)
  )[0]?.magnetLayout;
}

/**
 * Marks a catalog product as meaningfully updated inside its caller transaction.
 *
 * @param tx - Caller-owned catalog transaction.
 * @param productId - Product whose public content changed.
 * @rejects When the canonical product timestamp cannot be updated.
 */
async function touchProductUpdatedAt(
  tx: CatalogTransaction,
  productId: number,
) {
  await tx
    .update(schema.product)
    .set({ updatedAt: new Date() })
    .where(eq(schema.product.id, productId));
}

/**
 * Confirms that an administrative target has one of the accepted product types.
 *
 * @param tx - Caller-owned catalog transaction.
 * @param productId - Product to inspect.
 * @param expected - Accepted canonical product types.
 * @rejects When the target is absent or has another product type.
 */
async function assertProductHasType(
  tx: CatalogTransaction,
  productId: number,
  expected: CatalogProductType[],
) {
  const [row] = await tx
    .select({ slug: schema.productType.slug })
    .from(schema.product)
    .innerJoin(
      schema.productType,
      eq(schema.product.productTypeId, schema.productType.id),
    )
    .where(eq(schema.product.id, productId))
    .limit(1);
  if (!row || !expected.includes(catalogProductType(row.slug)))
    throw new Error("Pens catalog target has the wrong product type.");
}

/**
 * Requires bounded nonblank administrative text.
 *
 * @param value - Text to validate.
 * @param maximum - Maximum accepted length.
 * @param label - Field label used in errors.
 * @returns Trimmed validated text.
 * @throws When the text is empty or exceeds the maximum.
 */
function requireBoundedText(value: string, maximum: number, label: string) {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maximum)
    throw new Error(`${label} must be between 1 and ${maximum} characters.`);
  return trimmed;
}

/**
 * Validates the subtype-only fields accepted by Pen and refill product writes.
 *
 * @param input - Candidate product write.
 * @throws When a subtype field is missing, misplaced, or malformed.
 */
function assertPensProductFields(input: ProductWriteInput) {
  if (input.penPartRoles !== undefined) {
    if (!Object.hasOwn(penPartInterchangeabilityKeys, input.productTypeSlug))
      throw new Error("Only Pen parts may declare functional roles.");
    if (
      new Set(input.penPartRoles).size !== input.penPartRoles.length ||
      input.penPartRoles.some((role) => !penPartRoles.includes(role))
    )
      throw new Error("Pen part roles must be valid and unique.");
    if (
      !input.penPartRoles.some(
        (role) => `pen-${role}` === input.productTypeSlug,
      )
    )
      throw new Error("The primary product-type role must be retained.");
  }

  if (input.interchangeableParts && input.productTypeSlug !== "pen")
    throw new Error("Only Pens may declare interchangeable parts.");
  const mechanismId = input.mechanismId ?? null;
  const refillModel = input.refillModel?.trim() ?? null;
  if (input.productTypeSlug === "pen-mechanism") {
    if (!mechanismId) throw new Error("A Pen mechanism type is required.");
  } else if (mechanismId !== null) {
    throw new Error("Only Pen mechanism products may select a mechanism type.");
  }
  if (input.productTypeSlug === "refill") {
    if (!refillModel || refillModel.length > 200)
      throw new Error("A refill model is required.");
    if (input.materialAssignments.length || input.finishOptions.length)
      throw new Error("Refills do not support material or appearance options.");
  } else if (refillModel !== null) {
    throw new Error("Only refill products may declare a refill model.");
  }
  if (
    input.productTypeSlug === "fountain-pen" ||
    input.productTypeSlug === "nib" ||
    input.productTypeSlug === "pen" ||
    input.productTypeSlug.startsWith("pen-") ||
    input.productTypeSlug === "refill"
  ) {
    if (
      Object.values(input.specs).some((value) => value != null) ||
      input.magnetLayout != null ||
      input.magnetConfiguration != null ||
      input.includedInsertProductId != null ||
      input.includedPlateProductId != null
    )
      throw new Error("Pens and refills do not support legacy product specs.");
  }
  const normalizedAliases = (input.aliases ?? []).map((label) => {
    const normalized = normalizeCatalogSearch(label);
    if (!label.trim() || label.trim().length > 80 || !normalized)
      throw new Error("Product aliases must be between 1 and 80 characters.");
    return normalized;
  });
  if (new Set(normalizedAliases).size !== normalizedAliases.length)
    throw new Error("Duplicate product aliases are not allowed.");

  const compatibility = input.refillCompatibility ?? [];
  if (input.productTypeSlug !== "pen" && compatibility.length)
    throw new Error("Only Pens may declare refill compatibility.");
  const keys = compatibility.map(({ targetGroupId, targetRefillProductId }) => {
    if ((targetGroupId === null) === (targetRefillProductId === null))
      throw new Error("Refill compatibility must select exactly one target.");
    return targetGroupId === null
      ? `refill:${targetRefillProductId}`
      : `group:${targetGroupId}`;
  });
  if (new Set(keys).size !== keys.length)
    throw new Error("Duplicate refill compatibility is not allowed.");
}

/**
 * Replaces a Pen's complete refill compatibility set.
 *
 * @param tx - Caller-owned product transaction.
 * @param productId - Pen receiving the replacement set.
 * @param input - Product write containing the complete compatibility set.
 * @rejects When a selected compatibility target does not exist.
 */
async function replaceRefillCompatibility(
  tx: CatalogTransaction,
  productId: number,
  input: ProductWriteInput,
) {
  await tx
    .delete(schema.refillCompatibilityAssertion)
    .where(eq(schema.refillCompatibilityAssertion.penProductId, productId));
  const compatibility = input.refillCompatibility ?? [];
  if (!compatibility.length) return;

  const groupIds = compatibility.flatMap(({ targetGroupId }) =>
    targetGroupId === null ? [] : [targetGroupId],
  );
  const refillIds = compatibility.flatMap(({ targetRefillProductId }) =>
    targetRefillProductId === null ? [] : [targetRefillProductId],
  );
  const [groups, refills] = await Promise.all([
    groupIds.length
      ? tx
          .select({ id: schema.refillCompatibilityGroup.id })
          .from(schema.refillCompatibilityGroup)
          .where(inArray(schema.refillCompatibilityGroup.id, groupIds))
      : Promise.resolve([]),
    refillIds.length
      ? tx
          .select({ id: schema.productDetailRefill.id })
          .from(schema.productDetailRefill)
          .where(inArray(schema.productDetailRefill.id, refillIds))
      : Promise.resolve([]),
  ]);
  if (groups.length !== groupIds.length || refills.length !== refillIds.length)
    throw new Error("Refill compatibility target does not exist.");
  await tx.insert(schema.refillCompatibilityAssertion).values(
    compatibility.map((target) => ({
      penProductId: productId,
      ...target,
    })),
  );
}

/**
 * Replaces one product's searchable aliases inside its caller transaction.
 *
 * @param tx - Caller-owned product transaction.
 * @param productId - Product receiving the aliases.
 * @param aliases - Complete replacement alias labels.
 * @param authoredByClerkId - Actor authoring the replacement set.
 */
async function replaceProductAliases(
  tx: CatalogTransaction,
  productId: number,
  aliases: string[],
  authoredByClerkId: string,
) {
  await tx
    .delete(schema.productAlias)
    .where(eq(schema.productAlias.productId, productId));
  if (!aliases.length) return;
  await tx.insert(schema.productAlias).values(
    aliases.map((value) => {
      const label = value.trim();
      return {
        authoredByClerkId,
        label,
        normalizedValue: normalizeCatalogSearch(label),
        productId,
      };
    }),
  );
}

/**
 * Loads both directions of physical actuation without exposing hidden endpoints.
 * @param db - Read-capable database or transaction.
 * @param productIds - Product identities whose relationships are requested.
 * @param viewer - Current visibility context.
 * @returns Visible summaries indexed in both directions.
 */
async function loadPenActuation(
  db: Pick<Database, "select">,
  productIds: number[],
  viewer?: CatalogViewer,
) {
  const forward = new Map<number, CatalogPenActuationPart[]>();
  const reverse = new Map<number, CatalogPenActuationPart[]>();
  if (!productIds.length) return { forward, reverse };
  const actuator = alias(schema.product, "actuating_product");
  const mechanism = alias(schema.product, "actuated_product");
  const actuatorType = alias(schema.productType, "actuating_type");
  const mechanismType = alias(schema.productType, "actuated_type");
  const rows = await db
    .select({
      actuator,
      mechanism,
      actuatorType,
      mechanismType,
    })
    .from(schema.penActuatorMechanism)
    .innerJoin(
      actuator,
      eq(actuator.id, schema.penActuatorMechanism.actuatorProductId),
    )
    .innerJoin(
      mechanism,
      eq(mechanism.id, schema.penActuatorMechanism.mechanismProductId),
    )
    .innerJoin(actuatorType, eq(actuatorType.id, actuator.productTypeId))
    .innerJoin(mechanismType, eq(mechanismType.id, mechanism.productTypeId))
    .where(
      or(inArray(actuator.id, productIds), inArray(mechanism.id, productIds)),
    )
    .orderBy(asc(actuator.id), asc(mechanism.id));
  const roles = await loadPenPartRoles(
    db,
    rows.flatMap(({ actuator, mechanism }) => [actuator.id, mechanism.id]),
  );
  for (const row of rows) {
    const endpoints = [row.actuator, row.mechanism];
    if (
      endpoints.some(
        (part) =>
          !hasPermission(viewer, "products.manage") &&
          !(part.approvalStatus === "approved" && !part.isPrivate) &&
          part.ownerClerkId !== viewer?.clerkId,
      )
    )
      continue;
    const actuatorPart: CatalogPenActuationPart = {
      id: row.actuator.id,
      name: row.actuator.name,
      slug: row.actuator.slug,
      productTypeName: row.actuatorType.name,
      productTypeSlug: catalogProductType(row.actuatorType.slug),
      penPartRoles: getPenPartRoles({
        productTypeSlug: row.actuatorType.slug,
        penPartRoles: roles.get(row.actuator.id),
      }),
    };
    const mechanismPart: CatalogPenActuationPart = {
      id: row.mechanism.id,
      name: row.mechanism.name,
      slug: row.mechanism.slug,
      productTypeName: row.mechanismType.name,
      productTypeSlug: catalogProductType(row.mechanismType.slug),
      penPartRoles: getPenPartRoles({
        productTypeSlug: row.mechanismType.slug,
        penPartRoles: roles.get(row.mechanism.id),
      }),
    };
    const mechanisms = forward.get(actuatorPart.id) ?? [];
    mechanisms.push(mechanismPart);
    forward.set(actuatorPart.id, mechanisms);
    const actuators = reverse.get(mechanismPart.id) ?? [];
    actuators.push(actuatorPart);
    reverse.set(mechanismPart.id, actuators);
  }
  return { forward, reverse };
}

/**
 * Replaces either editor's view of the same physical actuation relationship.
 * @param tx - Caller-owned catalog transaction.
 * @param productId - Authored endpoint identity.
 * @param input - Validated product draft and actor.
 * @rejects When endpoints are invalid, hidden, duplicated or self-referential.
 */
async function replacePenActuation(
  tx: CatalogTransaction,
  productId: number,
  input: ProductWriteInput,
) {
  const directions = [
    { ids: input.actuatedMechanismProductIds, forward: true },
    { ids: input.actuatingPartProductIds, forward: false },
  ];
  for (const { ids, forward } of directions) {
    if (ids === undefined) continue;
    if (
      new Set(ids).size !== ids.length ||
      ids.some((id) => !Number.isSafeInteger(id) || id <= 0 || id === productId)
    )
      throw new Error("web.pens.actuation.invalid");
    const ownRoles = await loadPenPartRoles(tx, [productId]);
    const actuator = getPenPartRoles({
      productTypeSlug: input.productTypeSlug,
      penPartRoles: ownRoles.get(productId),
    }).includes("actuator");
    if (forward ? !actuator : input.productTypeSlug !== "pen-mechanism") {
      if (ids.length) throw new Error("web.pens.actuation.invalid");
      continue;
    }
    const targets = ids.length
      ? await tx
          .select({
            id: schema.product.id,
            productTypeSlug: schema.productType.slug,
            approvalStatus: schema.product.approvalStatus,
            isPrivate: schema.product.isPrivate,
            ownerClerkId: schema.product.ownerClerkId,
          })
          .from(schema.product)
          .innerJoin(
            schema.productType,
            eq(schema.productType.id, schema.product.productTypeId),
          )
          .where(inArray(schema.product.id, ids))
          .orderBy(asc(schema.product.id))
          .for("update", { of: schema.product })
      : [];
    const targetRoles = await loadPenPartRoles(tx, ids);
    if (
      targets.length !== ids.length ||
      targets.some(
        (part) =>
          (forward
            ? part.productTypeSlug !== "pen-mechanism"
            : !getPenPartRoles({
                ...part,
                penPartRoles: targetRoles.get(part.id),
              }).includes("actuator")) ||
          (!hasPermission(input.actor, "products.manage") &&
            part.ownerClerkId !== input.actor.clerkId &&
            (part.isPrivate || part.approvalStatus !== "approved")),
      )
    )
      throw new Error("web.pens.actuation.invalid");
    const ownColumn = forward
      ? schema.penActuatorMechanism.actuatorProductId
      : schema.penActuatorMechanism.mechanismProductId;
    const otherColumn = forward
      ? schema.penActuatorMechanism.mechanismProductId
      : schema.penActuatorMechanism.actuatorProductId;
    // A filtered editor cannot intentionally remove an endpoint it cannot see.
    const removable = await tx
      .select({ id: schema.product.id })
      .from(schema.penActuatorMechanism)
      .innerJoin(schema.product, eq(schema.product.id, otherColumn))
      .where(
        and(
          eq(ownColumn, productId),
          hasPermission(input.actor, "products.manage")
            ? undefined
            : or(
                eq(schema.product.ownerClerkId, input.actor.clerkId),
                and(
                  eq(schema.product.approvalStatus, "approved"),
                  eq(schema.product.isPrivate, false),
                ),
              ),
        ),
      )
      .orderBy(asc(schema.product.id))
      .for("update", { of: schema.product });
    if (removable.length)
      await tx.delete(schema.penActuatorMechanism).where(
        and(
          eq(ownColumn, productId),
          inArray(
            otherColumn,
            removable.map(({ id }) => id),
          ),
        ),
      );
    if (ids.length)
      await tx.insert(schema.penActuatorMechanism).values(
        ids.map((id) => ({
          actuatorProductId: forward ? productId : id,
          mechanismProductId: forward ? id : productId,
        })),
      );
  }
}

/**
 * Loads explicitly assigned canonical roles for a bounded set of products.
 * @param db - Read-capable database or transaction.
 * @param productIds - Physical part identities to load.
 * @returns Explicit assignments keyed by stable product identity.
 */
async function loadPenPartRoles(
  db: Pick<Database, "select">,
  productIds: number[],
): Promise<Map<number, PenPartRole[]>> {
  const result = new Map<number, PenPartRole[]>();
  if (!productIds.length) return result;
  const rows = await db
    .select({
      productId: schema.penPartRoleAssignment.partProductId,
      role: schema.catalogTerminologyConcept.key,
    })
    .from(schema.penPartRoleAssignment)
    .innerJoin(
      schema.catalogTerminologyConcept,
      eq(
        schema.catalogTerminologyConcept.id,
        schema.penPartRoleAssignment.conceptId,
      ),
    )
    .where(
      inArray(schema.penPartRoleAssignment.partProductId, [
        ...new Set(productIds),
      ]),
    );
  for (const row of rows) {
    const role = penPartRoles.find((role) => role === row.role);
    if (!role) continue;
    const roles = result.get(row.productId) ?? [];
    roles.push(role);
    result.set(row.productId, roles);
  }
  return result;
}
/**
 * Replaces reviewed roles while protecting relationships that depend on them.
 * @param tx - Caller-owned catalog transaction.
 * @param productId - Stable physical part identity.
 * @param input - Validated role replacement and actor context.
 * @rejects When removing an in-use role or persistence fails.
 */
async function replacePenPartRoles(
  tx: CatalogTransaction,
  productId: number,
  input: ProductWriteInput,
) {
  if (input.penPartRoles === undefined) return;
  const previous =
    (await loadPenPartRoles(tx, [productId])).get(productId) ?? [];
  if (
    previous.includes("actuator") &&
    !input.penPartRoles.includes("actuator")
  ) {
    const [association] = await tx
      .select({ id: schema.penActuatorMechanism.mechanismProductId })
      .from(schema.penActuatorMechanism)
      .where(eq(schema.penActuatorMechanism.actuatorProductId, productId))
      .limit(1);
    if (association) throw new Error("web.pens.actuation.roleInUse");
  }
  if (previous.some((role) => !input.penPartRoles?.includes(role))) {
    const [compatible] = await tx
      .select({ id: schema.penCompatiblePart.penProductId })
      .from(schema.penCompatiblePart)
      .where(eq(schema.penCompatiblePart.partProductId, productId))
      .limit(1);
    const [installed] = await tx
      .select({
        id: schema.collectionItemInstalledPenPart.partCollectionItemId,
      })
      .from(schema.collectionItemInstalledPenPart)
      .where(
        sql`collection_catalog_product(${schema.collectionItemInstalledPenPart.partCollectionItemId}) = ${productId}`,
      )
      .limit(1);
    if (compatible || installed) throw new Error("web.pens.partRoles.inUse");
  }
  const concepts = await tx
    .select({ id: schema.catalogTerminologyConcept.id })
    .from(schema.catalogTerminologyConcept)
    .where(
      and(
        eq(schema.catalogTerminologyConcept.namespace, "pen-part-role"),
        inArray(schema.catalogTerminologyConcept.key, input.penPartRoles),
      ),
    );
  if (concepts.length !== input.penPartRoles.length)
    throw new Error("Pen part roles do not exist.");
  await tx
    .delete(schema.penPartRoleAssignment)
    .where(eq(schema.penPartRoleAssignment.partProductId, productId));
  await tx
    .insert(schema.penPartRoleAssignment)
    .values(
      concepts.map(({ id }) => ({ conceptId: id, partProductId: productId })),
    );
  const compatiblePens = await tx
    .select({ pen: schema.productDetailPen })
    .from(schema.penCompatiblePart)
    .innerJoin(
      schema.productDetailPen,
      eq(schema.productDetailPen.id, schema.penCompatiblePart.penProductId),
    )
    .where(eq(schema.penCompatiblePart.partProductId, productId));
  for (const { pen } of compatiblePens)
    await tx
      .update(schema.penCompatiblePart)
      .set({
        requiresCustomization: penPartNeedsCustomization(
          input,
          penInterchangeabilityAnswers(pen),
        ),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.penCompatiblePart.penProductId, pen.id),
          eq(schema.penCompatiblePart.partProductId, productId),
        ),
      );
}

/**
 * Replaces one Pen's compatible-part set inside its caller transaction.
 *
 * @param tx - Active catalog transaction.
 * @param productId - Pen product receiving the replacement set.
 * @param input - Validated product write and actor context.
 * @rejects When a selected target is duplicated, hidden, missing, or not a Pen part.
 */
async function replaceCompatiblePenParts(
  tx: CatalogTransaction,
  productId: number,
  input: ProductWriteInput,
) {
  if (input.compatiblePartProductIds === undefined) {
    if (input.productTypeSlug === "pen" && input.interchangeableParts) {
      const existing = await tx
        .select({
          id: schema.product.id,
          productTypeSlug: schema.productType.slug,
        })
        .from(schema.penCompatiblePart)
        .innerJoin(
          schema.product,
          eq(schema.product.id, schema.penCompatiblePart.partProductId),
        )
        .innerJoin(
          schema.productType,
          eq(schema.productType.id, schema.product.productTypeId),
        )
        .where(eq(schema.penCompatiblePart.penProductId, productId));
      const roles = await loadPenPartRoles(
        tx,
        existing.map(({ id }) => id),
      );
      for (const part of existing) {
        await tx
          .update(schema.penCompatiblePart)
          .set({
            requiresCustomization: penPartNeedsCustomization(
              { ...part, penPartRoles: roles.get(part.id) },
              input.interchangeableParts,
            ),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(schema.penCompatiblePart.penProductId, productId),
              eq(schema.penCompatiblePart.partProductId, part.id),
            ),
          );
      }
    }
    return;
  }
  const partProductIds = input.compatiblePartProductIds;
  if (input.productTypeSlug !== "pen") {
    if (partProductIds.length)
      throw new Error("Only Pens may declare compatible parts.");
    return;
  }
  if (new Set(partProductIds).size !== partProductIds.length)
    throw new Error("A compatible Pen part may be selected only once.");
  if (partProductIds.includes(productId))
    throw new Error("A Pen cannot be compatible with itself.");

  const parts = partProductIds.length
    ? await tx
        .select({
          approvalStatus: schema.product.approvalStatus,
          id: schema.product.id,
          isPrivate: schema.product.isPrivate,
          ownerClerkId: schema.product.ownerClerkId,
          type: schema.productType.slug,
        })
        .from(schema.product)
        .innerJoin(
          schema.productType,
          eq(schema.product.productTypeId, schema.productType.id),
        )
        .innerJoin(
          schema.productDetailPenPart,
          eq(schema.product.id, schema.productDetailPenPart.id),
        )
        .where(inArray(schema.product.id, partProductIds))
        .orderBy(asc(schema.product.id))
        .for("update", { of: schema.product })
    : [];
  const acceptedTypes = new Set([
    "pen-actuator",
    "pen-clip",
    "pen-mechanism",
    "pen-tip",
    "pen-top-cap",
  ]);
  if (
    parts.length !== partProductIds.length ||
    parts.some(
      (part) =>
        !acceptedTypes.has(part.type) ||
        (!hasPermission(input.actor, "products.manage") &&
          part.ownerClerkId !== input.actor.clerkId &&
          (part.approvalStatus !== "approved" || part.isPrivate)),
    )
  )
    throw new Error("Compatible parts must be visible Pen-part products.");

  const [pen] = await tx
    .select()
    .from(schema.productDetailPen)
    .where(eq(schema.productDetailPen.id, productId));
  if (!pen) throw new Error("Pen does not exist.");
  const previous = await tx
    .select({ partProductId: schema.penCompatiblePart.partProductId })
    .from(schema.penCompatiblePart)
    .where(eq(schema.penCompatiblePart.penProductId, productId));
  const previousIds = new Set(
    previous.map(({ partProductId }) => partProductId),
  );
  const confirmed = new Set(input.customizationConfirmedPartProductIds ?? []);
  if ([...confirmed].some((id) => !partProductIds.includes(id)))
    throw new Error("Customization confirmation must name a selected part.");
  const rolesByProduct = await loadPenPartRoles(
    tx,
    parts.map(({ id }) => id),
  );
  const replacements = parts.map((part) => {
    const requiresCustomization = penPartNeedsCustomization(
      { productTypeSlug: part.type, penPartRoles: rolesByProduct.get(part.id) },
      penInterchangeabilityAnswers(pen),
    );
    if (
      requiresCustomization &&
      !previousIds.has(part.id) &&
      !confirmed.has(part.id)
    )
      throw new Error(
        "Customization confirmation is required for non-interchangeable parts.",
      );
    return {
      partProductId: part.id,
      penProductId: productId,
      requiresCustomization,
    };
  });

  await tx
    .delete(schema.penCompatiblePart)
    .where(eq(schema.penCompatiblePart.penProductId, productId));
  if (replacements.length)
    await tx.insert(schema.penCompatiblePart).values(replacements);
}

/**
 * Reads the standard interchangeability answers from stored Pen detail columns.
 * @param pen - Stored Pen facts, if present.
 * @returns Complete logical answers, defaulting missing facts to No.
 */
function penInterchangeabilityAnswers(
  pen: typeof schema.productDetailPen.$inferSelect | undefined,
) {
  return {
    tip: pen?.tipInterchangeable ?? false,
    clip: pen?.clipInterchangeable ?? false,
    topCap: pen?.topCapInterchangeable ?? false,
    actuator: pen?.actuatorInterchangeable ?? false,
    mechanism: pen?.mechanismInterchangeable ?? false,
  };
}

/**
 * Maps reviewed Pen answers to their stored columns.
 * @param value - Complete interchangeability answers.
 * @returns Replacement Pen detail columns.
 */
function penInterchangeabilityValues(
  value: NonNullable<CatalogProduct["interchangeableParts"]>,
) {
  return {
    tipInterchangeable: value.tip,
    clipInterchangeable: value.clip,
    topCapInterchangeable: value.topCap,
    actuatorInterchangeable: value.actuator,
    mechanismInterchangeable: value.mechanism,
  };
}

/**
 * Inserts the subtype row required by one canonical product type.
 *
 * @param tx - Caller-owned product transaction.
 * @param productId - New product identifier.
 * @param input - Validated product write.
 * @rejects When required facts are missing, forbidden facts are present, or persistence fails.
 */
async function insertProductSubtype(
  tx: CatalogTransaction,
  productId: number,
  input: ProductWriteInput,
) {
  const { specs } = input;
  switch (input.productTypeSlug) {
    case "fountain-pen":
      await writeFountainPenProduct(
        tx,
        productId,
        input.fountainPen,
        input.actor,
        true,
      );
      return;
    case "nib":
      await writeNibProduct(tx, productId, input.nib, true);
      return;
    case "pen":
      await tx.insert(schema.productDetailPen).values({
        id: productId,
        ...(input.interchangeableParts
          ? penInterchangeabilityValues(input.interchangeableParts)
          : {}),
      });
      return;
    case "pen-actuator":
    case "pen-clip":
    case "pen-mechanism":
    case "pen-tip":
    case "pen-top-cap":
      await tx.insert(schema.productDetailPenPart).values({ id: productId });
      if (input.productTypeSlug === "pen-actuator")
        await tx
          .insert(schema.productDetailPenActuator)
          .values({ id: productId });
      if (input.productTypeSlug === "pen-clip")
        await tx.insert(schema.productDetailPenClip).values({ id: productId });
      if (input.productTypeSlug === "pen-mechanism")
        await tx.insert(schema.productDetailPenMechanism).values({
          id: productId,
          mechanismId: input.mechanismId ?? 0,
        });
      if (input.productTypeSlug === "pen-tip")
        await tx.insert(schema.productDetailPenTip).values({ id: productId });
      if (input.productTypeSlug === "pen-top-cap")
        await tx
          .insert(schema.productDetailPenTopCap)
          .values({ id: productId });
      const [role] = await tx
        .select({ id: schema.catalogTerminologyConcept.id })
        .from(schema.catalogTerminologyConcept)
        .where(
          and(
            eq(schema.catalogTerminologyConcept.namespace, "pen-part-role"),
            eq(
              schema.catalogTerminologyConcept.key,
              input.productTypeSlug.slice(4),
            ),
          ),
        )
        .limit(1);
      if (!role) throw new Error("Pen part role does not exist.");
      await tx.insert(schema.penPartRoleAssignment).values({
        conceptId: role.id,
        partProductId: productId,
      });
      await replacePenPartRoles(tx, productId, input);
      return;
    case "refill": {
      const model = input.refillModel?.trim() ?? "";
      await tx.insert(schema.productDetailRefill).values({
        id: productId,
        makerId: input.makerId,
        model,
        normalizedModel: normalizeCatalogSearch(model),
      });
      return;
    }
    case "spinner":
      assertNoSliderOnlySpecs(input);
      await tx
        .insert(schema.productDetailSpinner)
        .values({ id: productId, ...spinnerSpecs(specs) });
      return;
    case "spinner-button":
      assertNoSliderOnlySpecs(input);
      await tx
        .insert(schema.productDetailSpinnerButton)
        .values({ id: productId, ...buttonSpecs(specs) });
      return;
    case "slider":
      await tx
        .insert(schema.productDetailSlider)
        .values({ id: productId, ...sliderSpecs(input) });
      return;
    case "slider-plate":
      assertNoSliderOnlySpecs(input);
      assertNoSliderComponentMeasurements(specs);
      await tx
        .insert(schema.productDetailSliderPlate)
        .values({ id: productId });
      return;
    case "slider-insert":
      assertNoSliderInsertBodySpecs(input);
      assertNoSliderComponentMeasurements(specs);
      await tx
        .insert(schema.productDetailSliderInsert)
        .values({ id: productId, magnetLayout: input.magnetLayout ?? "2x4" });
  }
}

/**
 * Updates exactly the subtype row belonging to one product.
 *
 * @param tx - Caller-owned product transaction.
 * @param productId - Product identifier.
 * @param input - Validated product write.
 * @rejects When required facts are missing, forbidden facts are present, or persistence fails.
 */
async function updateProductSubtype(
  tx: CatalogTransaction,
  productId: number,
  input: ProductWriteInput,
) {
  const updatedAt = new Date();
  const { specs } = input;
  switch (input.productTypeSlug) {
    case "fountain-pen":
      await writeFountainPenProduct(
        tx,
        productId,
        input.fountainPen,
        input.actor,
        false,
      );
      return;
    case "nib":
      await writeNibProduct(tx, productId, input.nib, false);
      return;
    case "pen":
      if (input.interchangeableParts)
        await tx
          .update(schema.productDetailPen)
          .set({
            ...penInterchangeabilityValues(input.interchangeableParts),
            updatedAt,
          })
          .where(eq(schema.productDetailPen.id, productId));
      return;
    case "pen-actuator":
    case "pen-clip":
    case "pen-tip":
    case "pen-top-cap":
      await replacePenPartRoles(tx, productId, input);
      return;
    case "pen-mechanism":
      await replacePenPartRoles(tx, productId, input);
      await tx
        .update(schema.productDetailPenMechanism)
        .set({ mechanismId: input.mechanismId ?? 0, updatedAt })
        .where(eq(schema.productDetailPenMechanism.id, productId));
      return;
    case "refill": {
      const model = input.refillModel?.trim() ?? "";
      await tx
        .update(schema.productDetailRefill)
        .set({
          makerId: input.makerId,
          model,
          normalizedModel: normalizeCatalogSearch(model),
          updatedAt,
        })
        .where(eq(schema.productDetailRefill.id, productId));
      return;
    }
    case "spinner":
      assertNoSliderOnlySpecs(input);
      await tx
        .update(schema.productDetailSpinner)
        .set({ ...spinnerSpecs(specs), updatedAt })
        .where(eq(schema.productDetailSpinner.id, productId));
      return;
    case "spinner-button":
      assertNoSliderOnlySpecs(input);
      await tx
        .update(schema.productDetailSpinnerButton)
        .set({ ...buttonSpecs(specs), updatedAt })
        .where(eq(schema.productDetailSpinnerButton.id, productId));
      return;
    case "slider":
      await tx
        .update(schema.productDetailSlider)
        .set({ ...sliderSpecs(input), updatedAt })
        .where(eq(schema.productDetailSlider.id, productId));
      return;
    case "slider-plate":
      assertNoSliderOnlySpecs(input);
      assertNoSliderComponentMeasurements(specs);
      await tx
        .update(schema.productDetailSliderPlate)
        .set({ updatedAt })
        .where(eq(schema.productDetailSliderPlate.id, productId));
      return;
    case "slider-insert":
      assertNoSliderInsertBodySpecs(input);
      assertNoSliderComponentMeasurements(specs);
      await tx
        .update(schema.productDetailSliderInsert)
        .set({ magnetLayout: input.magnetLayout ?? "2x4", updatedAt })
        .where(eq(schema.productDetailSliderInsert.id, productId));
  }
}

/**
 * Replaces exact-inclusion relationships.
 *
 * @param tx - Caller-owned product transaction.
 * @param productId - Product identifier.
 * @param input - Product write containing replacement relationships.
 * @rejects When authorization, relationship validation, or persistence fails.
 */
async function assertProductRelationships(
  tx: CatalogTransaction,
  productId: number,
  input: ProductWriteInput,
) {
  const includedInsertProductId = input.includedInsertProductId ?? null;
  const includedPlateProductId = input.includedPlateProductId ?? null;
  if (
    input.productTypeSlug !== "slider" &&
    (includedInsertProductId !== null || includedPlateProductId !== null)
  ) {
    throw new Error("Only sliders may declare included components.");
  }
  if (input.specs.usesInserts !== true && includedInsertProductId !== null) {
    throw new Error("A slider without insert use cannot include an insert.");
  }

  for (const relationship of [
    {
      id: includedInsertProductId,
      label: "insert",
      type: "slider-insert",
    },
    {
      id: includedPlateProductId,
      label: "plate",
      type: "slider-plate",
    },
  ] as const) {
    if (relationship.id === null) continue;
    if (relationship.id === productId)
      throw new Error(
        `A slider cannot include itself as its ${relationship.label}.`,
      );
    const [component] = await tx
      .select({
        approvalStatus: schema.product.approvalStatus,
        isPrivate: schema.product.isPrivate,
        magnetLayout: schema.productDetailSliderInsert.magnetLayout,
        ownerClerkId: schema.product.ownerClerkId,
        type: schema.productType.slug,
      })
      .from(schema.product)
      .innerJoin(
        schema.productType,
        eq(schema.product.productTypeId, schema.productType.id),
      )
      .leftJoin(
        schema.productDetailSliderInsert,
        eq(schema.product.id, schema.productDetailSliderInsert.id),
      )
      .where(eq(schema.product.id, relationship.id))
      .limit(1);
    if (
      !component ||
      component.type !== relationship.type ||
      (!hasPermission(input.actor, "products.manage") &&
        component.ownerClerkId !== input.actor.clerkId &&
        (component.approvalStatus !== "approved" || component.isPrivate))
    ) {
      throw new Error(
        `Included ${relationship.label} must be a ${relationship.type.replace("-", " ")}.`,
      );
    }
    if (
      relationship.type === "slider-insert" &&
      input.magnetConfiguration &&
      component.magnetLayout &&
      !sliderMagnetConfigurationIsValid(
        input.magnetConfiguration,
        component.magnetLayout,
      )
    ) {
      throw new Error("Slider magnet configuration does not match its layout.");
    }
  }
}

/**
 * Resolves independently selected fountain-pen materials into one canonical owner snapshot.
 * @param tx - Caller-owned item transaction.
 * @param productId - Fountain-pen catalog identity.
 * @param assignmentIds - Nonempty unique set of currently offered material options.
 * @returns Distinct canonical material components from every selected option.
 * @rejects When a selection is empty, duplicated, or not offered by this product.
 */
async function resolveIndependentProductMaterials(
  tx: CatalogTransaction,
  productId: number,
  assignmentIds: number[],
): Promise<MaterialSelection[]> {
  if (
    !assignmentIds.length ||
    new Set(assignmentIds).size !== assignmentIds.length
  )
    throw new CollectionRuleError(
      "invalid",
      "web.catalog.error.productMaterialRequired",
    );
  const selections = await Promise.all(
    assignmentIds.map((id) => resolveProductMaterial(tx, productId, id)),
  );
  return [
    ...new Map(
      selections
        .flat()
        .map((selection) => [
          `${selection.materialId}:${selection.materialSpecificId ?? "general"}`,
          selection,
        ]),
    ).values(),
  ];
}

/**
 * Validates product material.
 *
 * @param tx - Caller-owned database transaction.
 * @param productId - Product identifier.
 * @param materialAssignmentId - Currently offered assignment, or null for no material.
 * @returns All canonical components in the selected assignment.
 * @rejects When the material is not assigned to the product or the query fails.
 */
async function resolveProductMaterial(
  tx: CatalogTransaction,
  productId: number,
  materialAssignmentId: number | null,
) {
  if (materialAssignmentId === null) return [];
  const rows = await tx
    .select({
      materialId: schema.productMaterialComponent.materialId,
      materialSpecificId: schema.productMaterialComponent.materialSpecificId,
    })
    .from(schema.productMaterial)
    .innerJoin(
      schema.productMaterialComponent,
      eq(
        schema.productMaterialComponent.productMaterialId,
        schema.productMaterial.id,
      ),
    )
    .where(
      and(
        eq(schema.productMaterial.productId, productId),
        eq(schema.productMaterial.id, materialAssignmentId),
      ),
    )
    .for("share");
  if (!rows.length)
    throw new CollectionRuleError(
      "invalid",
      "web.materials.validation.invalidSpecific",
    );
  return rows;
}

/**
 * Replaces an owned item's complete material snapshot.
 *
 * @param tx - Caller-owned database transaction.
 * @param collectionItemId - Item receiving the snapshot.
 * @param materials - Canonical components copied from a product assignment.
 * @rejects When the snapshot cannot be replaced atomically.
 */
async function replaceCollectionItemMaterials(
  tx: CatalogTransaction,
  collectionItemId: number,
  materials: MaterialSelection[],
) {
  await tx
    .delete(schema.collectionItemMaterial)
    .where(
      eq(schema.collectionItemMaterial.collectionItemId, collectionItemId),
    );
  if (materials.length)
    await tx.insert(schema.collectionItemMaterial).values(
      materials.map((material) => ({
        collectionItemId,
        ...material,
      })),
    );
}

/**
 * Copies a product finish option onto a collection item.
 *
 * @param tx - Caller-owned database transaction.
 * @param productId - Product identifier.
 * @param sourceFinishOptionId - Source finish option identifier.
 * @param collectionItemId - Collection item identifier.
 * @rejects When the source option is missing or the database write fails.
 */
async function copyProductFinishOption(
  tx: CatalogTransaction,
  productId: number,
  sourceFinishOptionId: number,
  collectionItemId: number,
) {
  const [source] = await tx
    .select({
      colorEffectId: schema.finishOption.colorEffectId,
      patternId: schema.finishOption.patternId,
    })
    .from(schema.finishOption)
    .where(
      and(
        eq(schema.finishOption.id, sourceFinishOptionId),
        eq(schema.finishOption.productId, productId),
      ),
    )
    .limit(1);
  if (!source)
    throw new Error("Finish option is not available for this product.");

  const finishes = await tx
    .select({
      finishId: schema.finishOptionFinish.finishId,
      position: schema.finishOptionFinish.position,
    })
    .from(schema.finishOptionFinish)
    .where(eq(schema.finishOptionFinish.finishOptionId, sourceFinishOptionId))
    .orderBy(asc(schema.finishOptionFinish.position));
  const colors = await tx
    .select({
      colorId: schema.finishOptionColor.colorId,
      position: schema.finishOptionColor.position,
    })
    .from(schema.finishOptionColor)
    .where(eq(schema.finishOptionColor.finishOptionId, sourceFinishOptionId))
    .orderBy(asc(schema.finishOptionColor.position));
  const [snapshot] = await tx
    .insert(schema.finishOption)
    .values({
      collectionItemId,
      colorEffectId: source.colorEffectId,
      patternId: source.patternId,
      position: 0,
      sourceProductFinishOptionId: sourceFinishOptionId,
    })
    .returning({ id: schema.finishOption.id });
  if (!snapshot) throw new Error("Failed to create finish snapshot.");

  if (finishes.length) {
    await tx.insert(schema.finishOptionFinish).values(
      finishes.map(({ finishId, position }) => ({
        finishId,
        finishOptionId: snapshot.id,
        position,
      })),
    );
  }
  if (colors.length) {
    await tx.insert(schema.finishOptionColor).values(
      colors.map(({ colorId, position }) => ({
        colorId,
        finishOptionId: snapshot.id,
        position,
      })),
    );
  }
}

/**
 * Creates collection finish option.
 *
 * @param tx - Caller-owned database transaction.
 * @param input - Collection item and source or custom finish values.
 * @rejects When the finish values are invalid or the database write fails.
 */
async function createCollectionFinishOption(
  tx: CatalogTransaction,
  input: {
    /**
     * Collection item identifier.
     */
    collectionItemId: number;
    /**
     * Custom finish.
     */
    customFinish: ProductWriteFinishOption | null;
    /**
     * Product finish option identifier.
     */
    productFinishOptionId: number | null;
    /**
     * Product identifier.
     */
    productId: number;
  },
) {
  if (input.productFinishOptionId !== null && input.customFinish !== null) {
    throw new CollectionRuleError(
      "invalid",
      "Select at most one appearance option.",
    );
  }
  if (input.productFinishOptionId === null && input.customFinish === null)
    return;
  if (input.productFinishOptionId !== null) {
    await copyProductFinishOption(
      tx,
      input.productId,
      input.productFinishOptionId,
      input.collectionItemId,
    );
    return;
  }

  const customFinish = input.customFinish;
  if (!customFinish) return;
  await validateFinishOptions(tx, [customFinish]);
  const [option] = await tx
    .insert(schema.finishOption)
    .values({
      collectionItemId: input.collectionItemId,
      colorEffectId: customFinish.colorEffectId,
      patternId: customFinish.patternId ?? null,
      position: 0,
    })
    .returning({ id: schema.finishOption.id });
  if (!option) throw new Error("Failed to create finish snapshot.");

  if (customFinish.finishIds.length) {
    await tx.insert(schema.finishOptionFinish).values(
      customFinish.finishIds.map((finishId, position) => ({
        finishId,
        finishOptionId: option.id,
        position,
      })),
    );
  }
  if (customFinish.colorIds.length) {
    await tx.insert(schema.finishOptionColor).values(
      customFinish.colorIds.map((colorId, position) => ({
        colorId,
        finishOptionId: option.id,
        position,
      })),
    );
  }
}

/**
 * Replaces every finish option assigned to a product.
 *
 * @param tx - Caller-owned database transaction.
 * @param productId - Product identifier.
 * @param options - Replacement finish definitions in display order.
 * @rejects When an option is invalid or a database write fails.
 */
async function replaceProductFinishOptions(
  tx: CatalogTransaction,
  productId: number,
  options: ProductWriteFinishOption[],
) {
  await tx
    .delete(schema.finishOption)
    .where(eq(schema.finishOption.productId, productId));

  for (const [position, option] of options.entries()) {
    const [row] = await tx
      .insert(schema.finishOption)
      .values({
        colorEffectId: option.colorEffectId,
        patternId: option.patternId ?? null,
        position,
        productId,
      })
      .returning({ id: schema.finishOption.id });
    if (!row) throw new Error("Failed to create finish option.");

    if (option.finishIds.length) {
      await tx.insert(schema.finishOptionFinish).values(
        option.finishIds.map((finishId, componentPosition) => ({
          finishId,
          finishOptionId: row.id,
          position: componentPosition,
        })),
      );
    }
    if (option.colorIds.length) {
      await tx.insert(schema.finishOptionColor).values(
        option.colorIds.map((colorId, componentPosition) => ({
          colorId,
          finishOptionId: row.id,
          position: componentPosition,
        })),
      );
    }
  }
}

/**
 * Validates finish options.
 *
 * @param db - Application database.
 * @param options - Finish definitions whose references and structure are checked.
 * @rejects When an option is invalid or the reference query fails.
 */
async function validateFinishOptions(
  db: Pick<Database, "select">,
  options: ProductWriteFinishOption[],
) {
  const effectIds = [
    ...new Set(
      options.flatMap(({ colorEffectId }) =>
        colorEffectId === null ? [] : [colorEffectId],
      ),
    ),
  ];
  const effects = effectIds.length
    ? await db
        .select({ id: schema.colorEffect.id, slug: schema.colorEffect.slug })
        .from(schema.colorEffect)
        .where(inArray(schema.colorEffect.id, effectIds))
    : [];
  assertValidFinishOptions(options, effects);
}

/**
 * Validates finish-option structure and referenced color effects.
 *
 * @param options - Finish definitions to validate for completeness and uniqueness.
 * @param effects - Referenced effects with the slugs that govern color rules.
 * @throws When an option is incomplete or incompatible with its color effect.
 */
export function assertValidFinishOptions(
  options: ProductWriteFinishOption[],
  effects: Array<Pick<CatalogLookup, "id" | "slug">>,
) {
  const effectsById = new Map(effects.map((effect) => [effect.id, effect]));
  const signatures = new Set<string>();

  for (const option of options) {
    if (
      !option.finishIds.length &&
      !option.colorIds.length &&
      option.patternId == null
    ) {
      throw new Error("An appearance option requires a visible component.");
    }
    if (new Set(option.finishIds).size !== option.finishIds.length) {
      throw new Error("Duplicate finishes are not allowed.");
    }
    if (new Set(option.colorIds).size !== option.colorIds.length) {
      throw new Error("Duplicate colors are not allowed.");
    }
    if (!option.colorIds.length && option.colorEffectId !== null) {
      throw new Error("A color effect requires colors.");
    }
    if (option.colorIds.length && option.colorEffectId === null) {
      throw new Error("Colors require a color effect.");
    }
    const effect =
      option.colorEffectId === null
        ? null
        : effectsById.get(option.colorEffectId);
    if (option.colorEffectId !== null && !effect) {
      throw new Error("Color effect does not exist.");
    }
    if (effect?.slug === "fade" && option.colorIds.length < 2) {
      throw new Error("A fade requires at least two colors.");
    }
    if (effect?.slug === "solid" && option.colorIds.length !== 1) {
      throw new Error("A solid finish requires exactly one color.");
    }

    const signature = `${option.finishIds.join(",")}|${option.colorEffectId ?? ""}|${option.colorIds.join(",")}|${option.patternId ?? ""}`;
    if (signatures.has(signature)) {
      throw new Error("Duplicate finish options are not allowed.");
    }
    signatures.add(signature);
  }
}

/**
 * Rejects slider-only facts on all other catalog product types.
 *
 * @param input - Candidate product write.
 * @throws When magnet capability is present.
 */
function assertNoSliderOnlySpecs(input: ProductWriteInput) {
  if (
    input.specs.usesInserts != null ||
    input.magnetLayout != null ||
    input.magnetConfiguration != null
  )
    throw new Error("Slider-only specifications are not allowed.");
}

/**
 * Rejects slider-body-only facts while requiring an insert layout.
 *
 * @param input - Candidate slider insert write.
 * @throws When body facts are present or the insert layout is absent.
 */
function assertNoSliderInsertBodySpecs(input: ProductWriteInput) {
  if (input.specs.usesInserts != null || input.magnetConfiguration != null)
    throw new Error("Slider-body specifications are not allowed on inserts.");
  if (!input.magnetLayout)
    throw new Error("A slider insert magnet layout is required.");
}

/**
 * Builds an order-independent identity for one canonical material combination.
 *
 * @param combination - Material components whose order is not meaningful.
 * @returns Stable signature sorted by general and specific identifiers.
 */
function materialCombinationSignature(
  combination: Pick<MaterialCombination, "materials">,
) {
  return combination.materials
    .map(
      ({ materialId, materialSpecificId }) =>
        `${materialId}:${materialSpecificId ?? "general"}`,
    )
    .sort()
    .join("|");
}

/**
 * Inserts product assignment carriers and all of their canonical components.
 *
 * @param tx - Caller-owned database transaction.
 * @param productId - Product receiving the assignments.
 * @param combinations - Non-empty combinations to persist.
 * @rejects When a carrier or component cannot be inserted.
 */
async function insertProductMaterialCombinations(
  tx: CatalogTransaction,
  productId: number,
  combinations: MaterialCombination[],
) {
  for (const combination of combinations) {
    const [assignment] = await tx
      .insert(schema.productMaterial)
      .values({
        productId,
        weight: combination.weight?.value ?? null,
        weightUnit: combination.weight?.unit ?? null,
      })
      .returning({ id: schema.productMaterial.id });
    if (!assignment) throw new Error("Failed to create material assignment.");
    await tx.insert(schema.productMaterialComponent).values(
      combination.materials.map((component) => ({
        ...component,
        productMaterialId: assignment.id,
      })),
    );
  }
}

/**
 * Enforces product material and appearance cardinality before persistence.
 *
 * @param input - Product write containing its type, materials, and appearance.
 * @throws When required materials are missing or inserts carry unsupported appearance.
 */
function assertProductMaterialsAndAppearance(input: ProductWriteInput) {
  assertFountainPenProduct(input);
  if (!input.materialAssignments.length && input.productTypeSlug !== "refill")
    throw new Error("At least one material is required.");
  for (const combination of input.materialAssignments) {
    if (!combination.materials.length)
      throw new Error("At least one material is required.");
    const components = combination.materials.map(
      ({ materialId, materialSpecificId }) =>
        `${materialId}:${materialSpecificId ?? "general"}`,
    );
    if (new Set(components).size !== components.length)
      throw new Error("web.materials.validation.duplicateAssignment");
  }
  const combinations = input.materialAssignments.map(
    materialCombinationSignature,
  );
  if (new Set(combinations).size !== combinations.length)
    throw new Error("web.materials.validation.duplicateAssignment");
  if (
    !["slider", "spinner", "spinner-button"].includes(input.productTypeSlug) &&
    input.materialAssignments.some(({ weight }) => weight !== null)
  )
    throw new Error("Material-specific weights are not allowed.");
  if (input.productTypeSlug !== "slider-insert") return;
  if (input.materialAssignments.length !== 1)
    throw new Error("Slider inserts require exactly one material.");
  if (input.finishOptions.length)
    throw new Error("Slider inserts do not support appearance options.");
}

/**
 * Rejects obsolete measurement fields on slider plates and inserts.
 *
 * @param specs - Candidate component facts.
 * @throws When a component measurement is present.
 */
function assertNoSliderComponentMeasurements(
  specs: ProductWriteInput["specs"],
) {
  if (
    specs.weight != null ||
    specs.length != null ||
    specs.width != null ||
    specs.thickness != null
  ) {
    throw new Error("Slider plates and inserts do not store measurements.");
  }
}

/**
 * Selects slider body facts and enforces explicit insert semantics.
 *
 * @param input - Slider product write.
 * @returns Slider subtype columns.
 * @throws When insert use is absent or the magnet configuration is invalid.
 */
function sliderSpecs(input: ProductWriteInput) {
  const { specs } = input;
  if (typeof specs.usesInserts !== "boolean")
    throw new Error("A slider insert choice is required.");
  const includedInsertProductId = input.includedInsertProductId ?? null;
  const includedPlateProductId = input.includedPlateProductId ?? null;
  const magnetLayout =
    input.magnetLayout ?? (includedInsertProductId === null ? "2x4" : null);
  if (magnetLayout !== null && !sliderMagnetLayouts.includes(magnetLayout)) {
    throw new Error("Slider magnet layout is invalid.");
  }
  if (includedInsertProductId !== null && magnetLayout !== null) {
    throw new Error("An exact included insert owns the magnet layout.");
  }
  if (
    input.magnetConfiguration &&
    magnetLayout &&
    !sliderMagnetConfigurationIsValid(input.magnetConfiguration, magnetLayout)
  ) {
    throw new Error("Slider magnet configuration does not match its layout.");
  }
  return {
    includedInsertProductId,
    includedPlateProductId,
    length: specs.length?.value ?? null,
    lengthUnit: specs.length?.unit ?? null,
    magnetLayout,
    magnetConfiguration: input.magnetConfiguration ?? null,
    thickness: specs.thickness?.value ?? null,
    thicknessUnit: specs.thickness?.unit ?? null,
    weight: specs.weight?.value ?? null,
    weightUnit: specs.weight?.unit ?? null,
    width: specs.width?.value ?? null,
    widthUnit: specs.width?.unit ?? null,
    usesInserts: specs.usesInserts,
  };
}

/**
 * Selects spinner-specific product specifications.
 *
 * @param specs - Product specifications to map into spinner columns.
 * @returns Spinner specification columns.
 */
function spinnerSpecs(specs: ProductWriteInput["specs"]) {
  return {
    ...(specs.bearing !== undefined
      ? { bearing: normalizeOptionalText(specs.bearing) }
      : {}),
    buttonDiameter: specs.buttonDiameter?.value ?? null,
    buttonDiameterUnit: specs.buttonDiameter?.unit ?? null,
    compatibleButtonId: specs.compatibleButtonId ?? null,
    length: specs.length?.value ?? null,
    lengthUnit: specs.length?.unit ?? null,
    ...(specs.spinDiameter !== undefined
      ? {
          spinDiameter: specs.spinDiameter?.value ?? null,
          spinDiameterUnit: specs.spinDiameter?.unit ?? null,
        }
      : {}),
    thickness: specs.thickness?.value ?? null,
    thicknessUnit: specs.thickness?.unit ?? null,
    thicknessWithButton: specs.thicknessWithButton?.value ?? null,
    thicknessWithButtonUnit: specs.thicknessWithButton?.unit ?? null,
    weight: specs.weight?.value ?? null,
    weightUnit: specs.weight?.unit ?? null,
    width: specs.width?.value ?? null,
    widthUnit: specs.width?.unit ?? null,
  };
}

/**
 * Trims optional text and collapses blank input to `null`.
 *
 * @param value - Optional text to normalize.
 * @returns Trimmed text, or `null` when absent or blank.
 */
function normalizeOptionalText(value: string | null | undefined) {
  return value?.trim() || null;
}

/**
 * Trims an optional HTTP(S) URL and removes trailing slashes.
 *
 * @param value - Optional URL to normalize.
 * @returns URL without trailing slashes, or `null` when absent or blank.
 * @throws When a nonblank value is not an HTTP(S) URL.
 */
function normalizeOptionalUrl(value: string | null | undefined) {
  const normalized = value?.trim().replace(/\/+$/, "") || null;
  if (!normalized) return null;
  try {
    if (["http:", "https:"].includes(new URL(normalized).protocol))
      return normalized;
  } catch {
    // Invalid URLs share the same service-boundary error below.
  }
  throw new Error("Product links must use HTTP or HTTPS.");
}

/**
 * Collapses an absent or whitespace-only description to `null`.
 *
 * @param value - Optional description to inspect.
 * @returns The original nonblank description, otherwise `null`.
 */
function normalizeOptionalDescription(value: string | null | undefined) {
  return value?.trim() ? value : null;
}

/**
 * Resolves a valid product or collection-item approval transition.
 *
 * @param current - Current durable approval state.
 * @param action - Requested administrative action.
 * @returns The resulting approval state.
 * @throws When the requested transition is not allowed.
 */
function nextApprovalStatus(
  current: CatalogApprovalStatus,
  action: CatalogApprovalAction,
): CatalogApprovalStatus {
  if (current === "pending" && action === "approve") return "approved";
  if (current === "pending" && action === "reject") return "rejected";
  if (current !== "pending" && action === "reverse") return "pending";
  throw new Error("Approval transition is invalid.");
}

/**
 * Selects spinner-button product specifications.
 *
 * @param specs - Product specifications to map into spinner-button columns.
 * @returns Spinner-button specification columns.
 */
function buttonSpecs(specs: ProductWriteInput["specs"]) {
  return {
    diameter: specs.diameter?.value ?? null,
    diameterUnit: specs.diameter?.unit ?? null,
    thickness: specs.thickness?.value ?? null,
    thicknessUnit: specs.thickness?.unit ?? null,
    weight: specs.weight?.value ?? null,
    weightUnit: specs.weight?.unit ?? null,
  };
}

/**
 * Adds a hashed actor identifier to log attributes.
 *
 * @param actorClerkId - Actor clerk identifier.
 * @param attributes - Safe fields to attach to the operation log.
 * @returns Log attributes containing the hashed actor identifier.
 */
function actorAttributes(
  actorClerkId: string,
  attributes: Record<string, unknown> = {},
) {
  return {
    attributes: {
      ...attributes,
      clerkIdHash: hashLogIdentifier(actorClerkId),
    },
  };
}

/**
 * Builds structured log attributes for a product mutation.
 *
 * @param input - Product fields used to build safe operation-log attributes.
 * @returns Structured product-mutation log attributes.
 */
function productAttributes(input: ProductWriteInput) {
  return actorAttributes(input.actor.clerkId, {
    finishOptionCount: input.finishOptions.length,
    materialAssignments: input.materialAssignments,
    productTypeSlug: input.productTypeSlug,
    slug: input.slug,
  });
}
