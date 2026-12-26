import type {
  CatalogProduct,
  CatalogProductType,
  CatalogProductTypeSummary,
  PublicMakerSummary,
} from "@package/services";
import {
  getPenPartRoles,
  type PenPartProductType,
} from "@package/services/catalog-terminology";
import type { Measurement } from "@package/services/measurements";
import type { TranslationKey } from "@pocket-trash/localizations";
import type { PublicCollectionOwnerWithItems } from "./catalog-api";
import {
  type CatalogFilters,
  collectionFilterItem,
  hasCatalogFilters,
  matchesCatalogFilters,
  productFilterItem,
} from "./catalog-filters";
import {
  type DirectorySearchState,
  rankedDirectoryIds,
} from "./directory-search";

/**
 * Lists the product types that have products, labelled and sorted, as the products directory shows them.
 *
 * @param products - Every public product.
 * @param productTypes - Product types and their directory group.
 * @param label - Names a product type.
 * @param locale - Sort locale.
 * @returns Product types with products.
 */
export function directoryProductTypes(
  products: readonly CatalogProduct[],
  productTypes: readonly CatalogProductTypeSummary[],
  label: (slug: CatalogProductType, name: string) => string,
  locale: string,
) {
  const types = new Map(productTypes.map((type) => [type.slug, type]));
  const shown = new Map<
    CatalogProductType,
    {
      /** Localized product-type label. */
      label: string;
      /** Product-type metadata. */
      productType: CatalogProductTypeSummary;
      /** Supported filter slug. */
      slug: CatalogProductType;
    }
  >();
  for (const product of products) {
    const productType = types.get(product.productTypeSlug);
    if (!productType || shown.has(product.productTypeSlug)) continue;
    shown.set(product.productTypeSlug, {
      label: label(product.productTypeSlug, productType.name),
      productType,
      slug: product.productTypeSlug,
    });
  }
  return [...shown.values()].sort((left, right) =>
    left.label.localeCompare(right.label, locale),
  );
}

/**
 * Keeps the products that match the filters and, with a query, the search, in search rank order.
 *
 * @param products - Every public product.
 * @param search - Ranked search matches.
 * @param filters - Selected filters; their query is ignored.
 * @param searchQuery - Search text.
 * @returns Matching products.
 */
export function filterDirectoryProducts(
  products: readonly CatalogProduct[],
  search: DirectorySearchState,
  filters: CatalogFilters,
  searchQuery: string,
) {
  const query = searchQuery.trim();
  const rank = new Map(
    rankedDirectoryIds(search.items, new Set(["product"])).map((id, index) => [
      id,
      index,
    ]),
  );
  const filterOnly = { ...filters, query: "" };
  return products
    .filter(
      (product) =>
        matchesCatalogFilters(productFilterItem(product), filterOnly) &&
        (!query || rank.has(product.id)),
    )
    .sort((left, right) =>
      query
        ? (rank.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
          (rank.get(right.id) ?? Number.MAX_SAFE_INTEGER)
        : 0,
    );
}

/**
 * Keeps the public collections whose items match the filters and, with a query, the search.
 *
 * Without a query the newest collections come first; with one, the search rank decides.
 *
 * @param owners - Owners with their collections and items.
 * @param search - Ranked search matches.
 * @param filters - Selected filters; their query is ignored.
 * @param searchQuery - Search text.
 * @returns Matching collections with their owners, and the public items the filters ran on.
 */
export function filterPublicCollections(
  owners: readonly PublicCollectionOwnerWithItems[],
  search: DirectorySearchState,
  filters: CatalogFilters,
  searchQuery: string,
) {
  const query = searchQuery.trim();
  const publicItems = owners.flatMap(({ items }) =>
    items.filter(
      ({ approvalStatus, collectionIsPrivate, isPrivate }) =>
        approvalStatus === "approved" && !(collectionIsPrivate || isPrivate),
    ),
  );
  const filterOnly = { ...filters, query: "" };
  const matching = new Set(
    publicItems
      .filter((item) =>
        matchesCatalogFilters(
          collectionFilterItem(item, publicItems),
          filterOnly,
        ),
      )
      .map(({ collectionId }) => collectionId),
  );
  const rank = new Map(
    rankedDirectoryIds(
      search.items,
      new Set(["collection"]),
      new Set(["collection_item"]),
    ).map((id, index) => [id, index]),
  );
  const hasFilters = hasCatalogFilters(filterOnly);
  const collections = owners
    .flatMap((owner) =>
      owner.collections
        .filter(({ isPrivate }) => !isPrivate)
        .map((collection) => ({ collection, owner })),
    )
    .filter(
      ({ collection }) =>
        (!hasFilters || matching.has(collection.id)) &&
        (!query || rank.has(collection.id)),
    )
    .sort((left, right) =>
      query
        ? (rank.get(left.collection.id) ?? Number.MAX_SAFE_INTEGER) -
          (rank.get(right.collection.id) ?? Number.MAX_SAFE_INTEGER)
        : new Date(right.collection.updatedAt).getTime() -
          new Date(left.collection.updatedAt).getTime(),
    );
  return { collections, publicItems };
}

/**
 * Ranks the search's matches inside one collection.
 *
 * @param search - Ranked search matches.
 * @param collectionId - Collection ID.
 * @returns Rank by collection item ID.
 */
export function collectionItemRank(
  search: DirectorySearchState,
  collectionId: number,
) {
  return new Map(
    search.items
      .flatMap((result) =>
        result.kind === "collection_item" && result.parentId === collectionId
          ? [result.id]
          : [],
      )
      .map((id, index) => [id, index]),
  );
}

/**
 * Keeps directory records the search ranked, in rank order, or all of them without a query.
 *
 * @param records - Every record.
 * @param query - Search text.
 * @param ids - Ranked record IDs.
 * @returns Records to show.
 * @template T - Record with an ID.
 */
export function searchedRecords<
  T extends {
    /** Record ID. */
    id: number;
  },
>(records: readonly T[], query: string, ids: readonly number[]) {
  if (!query.trim()) return [...records];
  const byId = new Map(records.map((record) => [record.id, record]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/**
 * Picks the eight most-collected makers, then by name.
 *
 * @param makers - Makers to rank.
 * @returns Popular makers.
 */
export function popularMakers(makers: readonly PublicMakerSummary[]) {
  return [...makers]
    .sort(
      (left, right) =>
        right.collectionItemCount - left.collectionItemCount ||
        left.name.localeCompare(right.name, "en-US", { sensitivity: "base" }),
    )
    .slice(0, 8);
}

/**
 * Lists a product's measurements as the detail page shows them.
 *
 * @param product - Product.
 * @returns Label keys and measurements, empty for types without them.
 */
export function productSpecs(
  product: CatalogProduct,
): [TranslationKey, Measurement | null][] {
  const weight: [TranslationKey, Measurement | null] = [
    "web.catalog.field.defaultWeight",
    product.weight,
  ];
  switch (product.productTypeSlug) {
    case "spinner":
      return [
        weight,
        ["web.archive.spec.length", product.length],
        ["web.catalog.field.width", product.width],
        ["web.catalog.field.thickness", product.thickness],
        ["web.catalog.field.thicknessWithButton", product.thicknessWithButton],
        ["web.catalog.field.buttonDiameter", product.buttonDiameter],
        ["web.catalog.field.spinDiameter", product.spinDiameter],
      ];
    case "spinner-button":
      return [
        weight,
        ["web.archive.spec.diameter", product.diameter],
        ["web.catalog.field.thickness", product.thickness],
      ];
    case "slider":
    case "slider-insert":
    case "slider-plate":
      return [
        weight,
        ["web.archive.spec.length", product.length],
        ["web.catalog.field.width", product.width],
        ["web.catalog.field.thickness", product.thickness],
      ];
    default:
      return [];
  }
}

/**
 * Groups compatible pen parts by each role they fill, as the product page lists them.
 *
 * @param parts - Compatible parts.
 * @returns Parts by pen part type, in role order.
 */
export function compatiblePartsByType(
  parts: CatalogProduct["compatibleParts"],
) {
  const byType = new Map<
    PenPartProductType,
    CatalogProduct["compatibleParts"]
  >();
  for (const part of parts) {
    for (const role of getPenPartRoles(part)) {
      const type: PenPartProductType = `pen-${role}`;
      byType.set(type, [...(byType.get(type) ?? []), part]);
    }
  }
  return byType;
}
