import { hashObject } from "../lib/hash.js";
import type {
  GrimsmoKnifeSourceName,
  GrimsmoPenSourceName,
  GrimsmoSourceName,
  NormalizedAutmogPen,
  NormalizedGrimsmoKnifeVariation,
  NormalizedGrimsmoPenVariation,
  SagaCatalogSnapshot,
  ScraperSourceName,
} from "../scraper-types.js";
import { scraperSources } from "../scraper-types.js";

/**
 * Builds the deterministic item job ID for an Autmog pen state.
 *
 * @param item - Normalized source item to persist or identify.
 *
 * @returns Deterministic Autmog pen job ID.
 */
export function getAutmogPenJobId(item: NormalizedAutmogPen): string {
  return createJobId("autmog", "pen", item.sourceProductId, item.detailsHash);
}

/**
 * Builds the deterministic upload job ID for a canonical Autmog source image.
 *
 * @param input - Canonical listing and mutable source-image identity.
 * @returns Deterministic canonical image upload job ID.
 */
export function getAutmogImageUploadJobId(input: {
  /** Canonical source-listing identifier. */
  listingId: number;
  /** Stable Shopify image identifier. */
  sourceImageId: string;
  /** Current Shopify image URL. */
  sourceUrl: string;
}): string {
  return createJobId(
    "autmog",
    "catalog-image",
    String(input.listingId),
    input.sourceImageId,
    hashObject(input.sourceUrl),
  );
}

/**
 * Builds the archive reconciliation job ID for an Autmog snapshot.
 * Sorts source product IDs before hashing, so input ordering does not affect the ID.
 *
 * @param sourceProductIds - Product IDs observed in the complete source snapshot.
 *
 * @returns Deterministic archive reconciliation job ID.
 */
export function getAutmogArchiveJobId(sourceProductIds: readonly string[]) {
  return createJobId(
    "autmog",
    "archive",
    hashObject([...sourceProductIds].sort()),
  );
}

/**
 * Builds the deterministic upload job ID for a temporary image version.
 *
 * @param input - Operation-specific normalized values and controls.
 *
 * @returns Deterministic image upload job ID.
 */
export function getTmpImageUploadJobId(input: {
  /**
   * Database identifier for the temporary image.
   */
  imageId: number;
  /**
   * Scraper source identifier for the record or job.
   */
  source: ScraperSourceName;
  /**
   * Stable hash of source image identity metadata.
   */
  sourceHash: string;
}): string {
  return createJobId(
    input.source,
    "image",
    "upload",
    String(input.imageId),
    input.sourceHash,
  );
}

/**
 * Builds the deterministic deletion job ID for a temporary image.
 *
 * @param input - Operation-specific normalized values and controls.
 *
 * @returns Deterministic image deletion job ID.
 */
export function getTmpImageDeleteJobId(input: {
  /**
   * Database identifier for the temporary image.
   */
  imageId: number;
  /**
   * Scraper source identifier for the record or job.
   */
  source: ScraperSourceName;
}): string {
  return createJobId(input.source, "image", "delete", String(input.imageId));
}

/**
 * Builds the deterministic item job ID for a Saga variation.
 *
 * @param source - Scraper source identifier.
 *
 * @param item - Normalized source item to persist or identify.
 *
 * @returns Deterministic pen variation job ID.
 */
export function getGrimsmoPenVariationJobId(
  source: GrimsmoPenSourceName,
  item: NormalizedGrimsmoPenVariation,
): string {
  return createJobId(
    source,
    "pen-variation",
    item.sourceHandle,
    item.detailsHash,
  );
}

/**
 * Builds the deterministic reconciliation job ID for Saga material discovery.
 *
 * @param materialNames - Normalized material names observed across the feed.
 * @returns Deterministic Saga material job ID independent of source ordering.
 */
export function getGrimsmoSagaMaterialsJobId(
  materialNames: readonly string[],
): string {
  return createJobId(
    scraperSources.grimsmoSaga,
    "materials",
    hashObject([...materialNames].sort()),
  );
}

/**
 * Builds the deterministic reconciliation job ID for a bounded Saga snapshot.
 *
 * @param snapshot - Compact taxonomy, appearance, and image source snapshot.
 * @returns Deterministic Saga catalog job ID.
 */
export function getGrimsmoSagaCatalogJobId(
  snapshot: SagaCatalogSnapshot,
): string {
  return createJobId(
    scraperSources.grimsmoSaga,
    "catalog",
    hashObject(snapshot),
  );
}

/**
 * Builds the deterministic upload job ID for a canonical Saga source image.
 *
 * @param input - Canonical listing and mutable source-image identity.
 * @returns Deterministic canonical Saga image upload job ID.
 */
export function getGrimsmoSagaImageUploadJobId(input: {
  /** Canonical source-listing identifier. */
  listingId: number;
  /** Stable Shopify image identifier. */
  sourceImageId: string;
  /** Current Shopify image URL. */
  sourceUrl: string;
}): string {
  return createJobId(
    scraperSources.grimsmoSaga,
    "catalog-image",
    String(input.listingId),
    input.sourceImageId,
    hashObject(input.sourceUrl),
  );
}

/**
 * Builds the deterministic item job ID for a Grimsmo knife variation.
 *
 * @param source - Scraper source identifier.
 *
 * @param item - Normalized source item to persist or identify.
 *
 * @returns Deterministic knife variation job ID.
 */
export function getGrimsmoKnifeVariationJobId(
  source: GrimsmoKnifeSourceName,
  item: NormalizedGrimsmoKnifeVariation,
): string {
  return createJobId(
    source,
    "knife-variation",
    item.sourceHandle,
    item.detailsHash,
  );
}

/**
 * Builds the reconciliation job ID for a Grimsmo source snapshot.
 * Sorts both handle sets before hashing, so input ordering does not affect the ID.
 *
 * @param input - Source and complete inventory and archive handle sets.
 *
 * @returns Deterministic Grimsmo reconciliation job ID.
 */
export function getGrimsmoVariationBatchJobId(input: {
  /**
   * Source handles currently present in inventory.
   */
  inventorySourceHandles: readonly string[];
  /**
   * Scraper source identifier for the record or job.
   */
  source: GrimsmoSourceName;
  /**
   * All source handles observed in the snapshot.
   */
  sourceHandles: readonly string[];
}): string {
  return createJobId(
    input.source,
    "variation-batch",
    hashObject({
      inventorySourceHandles: [...input.inventorySourceHandles].sort(),
      sourceHandles: [...input.sourceHandles].sort(),
    }),
  );
}

/**
 * Encodes stable job identity parts into a transport-safe identifier.
 *
 * @param parts - Stable job identity segments in hierarchy order.
 *
 * @returns Percent-encoded identity parts joined with stable separators.
 */
function createJobId(...parts: readonly string[]): string {
  return parts.map((part) => encodeURIComponent(part)).join("--");
}

/** Identifies an append-only Matthew family source-image state.
 * @param input - Stable listing, image identity, and public source URL.
 * @returns Deterministic portable upload job identifier.
 */
export function getMatthewImageUploadJobId(input: {
  /** Preserved source listing. */
  listingId: number;
  /** Stable source photo. */
  sourceImageId: string;
  /** Public media URL. */
  sourceUrl: string;
}): string {
  return createJobId(
    "matthew-martin",
    "catalog-image",
    String(input.listingId),
    input.sourceImageId,
    hashObject(input.sourceUrl),
  );
}
