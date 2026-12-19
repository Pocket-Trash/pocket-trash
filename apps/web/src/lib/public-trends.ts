import type {
  CollectionItemStatusTrendItem,
  PublicCollectionItemTrends,
  PublicCollectionMakerProductTrends,
  PublicCollectionMaterialTrends,
  PublicMakerProductTrend,
  PublicMaterialTrend,
  PublicPartAccessoryTrends,
  PublicProductTypeTrend,
  PublicStatusTrendValue,
  SliderTrendMetricId,
  SpinnerTrendMetricId,
} from "@package/services";
import {
  type CollectionItemStatusSearch,
  collectionItemStatusSearches,
} from "@package/services/catalog-terminology";
import type { TranslationKey } from "@pocket-trash/localizations";
import {
  type CatalogTrendsSearch,
  filterCatalogTrends,
} from "@/lib/catalog-filters";

/** Public Trends data that the URL filters narrow. */
export type PublicTrendsSource = {
  /** Exact approved public catalog-product material counts. */
  catalogMaterialTrends: PublicMaterialTrend[];
  /** Active privacy-safe material generation. */
  collectionMaterialTrends: PublicCollectionMaterialTrends | null;
  /** Active privacy-safe collection-item generation. */
  collectionTrends: PublicCollectionItemTrends | null;
  /** Active privacy-safe maker and product generation. */
  makerProductTrends: PublicCollectionMakerProductTrends | null;
  /** Active privacy-safe Parts and Accessories generation. */
  partAccessoryTrends: PublicPartAccessoryTrends | null;
  /** Exact public catalog-product counts. */
  trends: PublicProductTypeTrend[];
};

/** Labels for each Spinner metric. */
export const spinnerMetricLabelKeys: Record<
  SpinnerTrendMetricId,
  TranslationKey
> = {
  bearing: "web.catalog.field.bearing",
  bodyMaterial: "web.trends.material",
  buttonDiameter: "web.catalog.field.buttonDiameter",
  length: "web.archive.spec.length",
  maker: "web.trends.maker",
  spinDiameter: "web.catalog.field.spinDiameter",
  thickness: "web.catalog.field.thickness",
  thicknessWithButton: "web.catalog.field.thicknessWithButton",
  weight: "web.archive.spec.weight",
  width: "web.catalog.field.width",
};

/** Labels for each Slider metric. */
export const sliderMetricLabelKeys: Record<
  SliderTrendMetricId,
  TranslationKey
> = {
  bodyMaterial: "web.trends.sliderBodyMaterial",
  length: "web.archive.spec.length",
  magnetLayout: "web.slider.layout.label",
  maker: "web.trends.maker",
  plateMaterial: "web.trends.sliderPlateMaterial",
  positionCount: "web.slider.setup.clickCount",
  thickness: "web.catalog.field.thickness",
  weight: "web.archive.spec.weight",
  width: "web.catalog.field.width",
};

/** Status labels; unstatused describes current items without assignments. */
export const statusLabelKeys: Record<
  CollectionItemStatusSearch,
  TranslationKey
> = {
  grail: "web.collectionItemMetadata.grail",
  favorite: "web.collectionItemMetadata.favorite",
  "want-to-sell": "web.collectionItemMetadata.wantToSell",
  "want-to-trade": "web.collectionItemMetadata.wantToTrade",
  sold: "web.collectionItemMetadata.sold",
  unstatused: "web.collectionItemStatusTrends.unstatused",
};

/**
 * Narrows public Trends to the URL filters, as the Trends page shows them.
 *
 * @param source - Loaded public Trends.
 * @param search - Normalized URL filters.
 * @returns Rows for each table, plus the maker and product rows before the maker and product filters.
 */
export function scopePublicTrends(
  source: PublicTrendsSource,
  search: CatalogTrendsSearch,
) {
  const { makerId, materialId, materialSpecificId, productId, productTypeId } =
    search;
  /**
   * Keeps material rows for the selected product type and material level.
   *
   * @param values - Material rows across all scopes.
   * @returns Matching rows, largest first.
   */
  const filterMaterials = (values: PublicMaterialTrend[]) =>
    values
      .filter(
        (value) =>
          value.productTypeId === (productTypeId ?? null) &&
          value.isSpecificBreakdown === Boolean(materialId) &&
          (materialSpecificId
            ? value.materialSpecificId === materialSpecificId
            : materialId
              ? value.materialId === materialId
              : value.materialSpecificId === null),
      )
      .sort((left, right) => right.count - left.count);
  /**
   * Matches one maker or product row to the product-type and material filters.
   *
   * @param value - Maker or product row.
   * @returns Whether the row is in scope.
   */
  const inScope = (value: PublicMakerProductTrend) =>
    value.productTypeId === (productTypeId ?? null) &&
    value.materialId === (materialId ?? null) &&
    value.materialSpecificId === (materialSpecificId ?? null);
  const scopedMakers = (source.makerProductTrends?.makerValues ?? []).filter(
    inScope,
  );
  const scopedProducts = (
    source.makerProductTrends?.productValues ?? []
  ).filter(inScope);
  return {
    catalogMaterials: filterMaterials(source.catalogMaterialTrends),
    catalogTrends: filterCatalogTrends(source.trends, productTypeId),
    collectionMaterials: filterMaterials(
      source.collectionMaterialTrends?.itemValues ?? [],
    ),
    collectionTrends: filterCatalogTrends(
      source.collectionTrends?.values ?? [],
      productTypeId,
    ),
    collectorMaterials: filterMaterials(
      source.collectionMaterialTrends?.collectorValues ?? [],
    ),
    makers: makerId
      ? scopedMakers.filter((value) => value.makerId === makerId)
      : scopedMakers,
    partAccessoryTrends: filterCatalogTrends(
      source.partAccessoryTrends?.values ?? [],
      productTypeId,
    ),
    products: scopedProducts.filter(
      (value) =>
        (!makerId || value.makerId === makerId) &&
        (!productId || value.productId === productId),
    ),
    scopedMakers,
    scopedProducts,
  };
}

/**
 * Names a material row at the selected material level.
 *
 * @param value - Material row.
 * @param materialId - Selected general material, if any.
 * @param labels - Fallback labels.
 * @param labels.general - Label for the general material under a selected material.
 * @param labels.unspecified - Label for items without a material.
 * @returns Row label.
 */
export function materialTrendLabel(
  value: PublicMaterialTrend,
  materialId: number | undefined,
  labels: {
    /** Label for the general material under a selected material. */
    general: string;
    /** Label for items without a material. */
    unspecified: string;
  },
) {
  return materialId
    ? (value.materialSpecificName ?? labels.general)
    : (value.materialName ?? labels.unspecified);
}

/**
 * Links a material row to its products.
 *
 * @param value - Material row.
 * @returns Material page, or `undefined` for items without a material.
 */
export function materialTrendHref(value: PublicMaterialTrend) {
  if (!value.materialSlug) return undefined;
  return value.materialSpecificSlug
    ? `/materials/${value.materialSlug}/${value.materialSpecificSlug}`
    : `/materials/${value.materialSlug}`;
}

/**
 * Links a maker or product row to its products, keeping the filters a link can carry.
 *
 * @param value - Maker or product row.
 * @returns Product page or filtered catalog address.
 */
export function makerProductHref(value: PublicMakerProductTrend) {
  if (value.productSlug && value.productTypeSlug) {
    return `/products/${value.productTypeSlug}/${value.productSlug}`;
  }
  const query = new URLSearchParams({
    maker: value.makerId.toString(),
    view: "all",
  });
  if (value.materialId !== null)
    query.set("material", value.materialId.toString());
  if (value.productTypeSlug) query.set("type", value.productTypeSlug);
  return `/products?${query.toString()}`;
}

/**
 * Counts status assignments, preferring app-wide totals when they are larger.
 *
 * @param items - Public items with statuses.
 * @param totals - App-wide rounded totals, when shown.
 * @returns One row per status, in display order.
 */
export function statusTrendCounts(
  items: CollectionItemStatusTrendItem[],
  totals?: PublicStatusTrendValue[],
) {
  return collectionItemStatusSearches.map((status) => {
    const publicCount = items.filter((item) =>
      item.statuses.includes(status),
    ).length;
    const anonymous = totals?.find((value) => value.status === status);
    return {
      approximate: Boolean(anonymous),
      count: anonymous
        ? Math.max(anonymous.approximateItemCount, publicCount)
        : publicCount,
      publicCount,
      status,
    };
  });
}
