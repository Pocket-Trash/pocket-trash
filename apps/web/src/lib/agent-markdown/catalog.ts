import type {
  CatalogFinishOption,
  CatalogProduct,
  CatalogProductTypeSummary,
  ProductMaterialComponent,
  PublicMakerSummary,
  PublicMaterialSummary,
  PublicUserCollectionItem,
} from "@package/services";
import {
  formatMeasurement,
  type Measurement,
} from "@package/services/measurements";
import {
  DEFAULT_LOCALE,
  type TranslationKey,
} from "@pocket-trash/localizations";
import { finishOptionLabel } from "@/lib/catalog";
import type { PublicMakerPage } from "@/lib/catalog-api";
import { formatCatalogCopy, productTypeLabel } from "@/lib/catalog-copy";
import {
  filtersFromSearch,
  matchesCatalogFilters,
  parseCatalogProductsSearch,
  productFilterItem,
} from "@/lib/catalog-filters";
import {
  type DirectorySearchState,
  parseDirectorySearch,
  rankedDirectoryIds,
} from "@/lib/directory-search";
import type { PublicMaterialPage } from "@/lib/materials";
import { groupMaterials, sortPopularMaterials } from "@/lib/materials";
import {
  blocks,
  externalHref,
  imageExpiry,
  imageSection,
  leadImage,
  link,
  liveImages,
  type MarkdownImage,
  signedImageUrl,
  t,
  text,
  userText,
} from "./format";
import type { MarkdownMatch } from "./pages";

/**
 * Formats catalog copy, which tolerates keys a newer catalog adds.
 *
 * @param key - Translation key.
 * @param values - Interpolation values.
 * @returns English text.
 */
const copy = (key: string, values: Readonly<Record<string, unknown>> = {}) =>
  formatCatalogCopy(key, values, DEFAULT_LOCALE);

/**
 * Names a product's type as the page does.
 *
 * @param product - Product with its type.
 * @param product.productTypeName - Stored type name.
 * @param product.productTypeSlug - Type slug.
 * @returns Display name.
 */
function typeName(
  product: Pick<CatalogProduct, "productTypeName" | "productTypeSlug">,
) {
  return productTypeLabel(
    copy,
    product.productTypeSlug,
    product.productTypeName,
  );
}

/**
 * Builds a product's address.
 *
 * @param product - Product slugs.
 * @param product.productTypeSlug - Type slug.
 * @param product.slug - Product slug.
 * @returns Site path.
 */
const productHref = (product: { productTypeSlug: string; slug: string }) =>
  `/products/${product.productTypeSlug}/${product.slug}`;

/**
 * Builds a material component's address.
 *
 * @param material - Material, with its alloy or grade when it has one.
 * @returns Site path.
 */
const materialHref = (material: ProductMaterialComponent) =>
  material.specific
    ? `/materials/${material.slug}/${material.specific.slug}`
    : `/materials/${material.slug}`;

/**
 * Links each material of one combination, as the page joins them.
 *
 * @param materials - Components of one material combination.
 * @returns Markdown links joined with `+`.
 */
const materialLinks = (materials: ProductMaterialComponent[]) =>
  materials
    .map((material) =>
      link(material.specific?.name ?? material.name, materialHref(material)),
    )
    .join(" + ");

/**
 * Names a finish option as the page does.
 *
 * @param option - Finish option.
 * @returns Display name.
 */
function finishName(option: CatalogFinishOption) {
  const effect = option.colorEffect;
  return finishOptionLabel({
    ...option,
    colorEffect: effect && {
      ...effect,
      name:
        effect.slug === "fade" || effect.slug === "solid"
          ? copy(`web.catalog.colorEffect.${effect.slug}`)
          : effect.name,
    },
  });
}

/**
 * Lists products with their type, maker and lead image.
 *
 * @param products - Products in display order.
 * @returns Markdown list lines.
 */
function productList(products: readonly CatalogProduct[]) {
  return products
    .map((product) =>
      [
        `- ${link(product.name, productHref(product))}`,
        text(
          t("web.makers.productMakerAttribution", {
            maker: product.makerName,
            productType: typeName(product),
          }),
        ),
        leadImage(
          liveImages(product.images)[0],
          t("web.resources.detail.imageAlt", { name: product.name }),
        ),
      ]
        .filter(Boolean)
        .join(" · "),
    )
    .join("\n");
}

/**
 * Names an item's owner only when their profile is public.
 *
 * @param item - Public collection item.
 * @returns Username, the private-user label, or `undefined`.
 */
function owner(item: PublicUserCollectionItem) {
  if (!item.ownerIsProfilePublic) return t("web.profiles.privateUser");
  return item.ownerUsername ? text(item.ownerUsername) : undefined;
}

/**
 * Picks the image a collection item card shows: its own, then the product's.
 *
 * @param item - Public collection item.
 * @returns Lead image, if any.
 */
const itemImage = (item: PublicUserCollectionItem) =>
  liveImages(item.images)[0] ?? liveImages(item.productImages)[0];

/**
 * Lists collection items with their collection, owner and lead image.
 *
 * @param items - Public collection items.
 * @returns Markdown list lines.
 */
export function collectionItemList(items: readonly PublicUserCollectionItem[]) {
  return items
    .map((item) => {
      const collection = `/collections/${item.ownerUserId}/${item.collectionId}`;
      return [
        `- ${link(item.displayName, `${collection}/${item.collectionItemId}`)}`,
        link(item.collectionName, collection),
        owner(item),
        leadImage(
          itemImage(item),
          t("web.resources.detail.imageAlt", { name: item.displayName }),
        ),
      ]
        .filter(Boolean)
        .join(" · ");
    })
    .join("\n");
}

/**
 * Adds a section's lead-image expiry line under a list.
 *
 * @param images - Lead images the list printed.
 * @returns Expiry line, if any image link was printed.
 */
const listExpiry = (images: readonly (MarkdownImage | undefined)[]) =>
  imageExpiry(images.map((image) => image && signedImageUrl(image.url)));

/**
 * Explains a short or failed directory search, as the page does.
 *
 * @param query - Search text.
 * @param status - Search state.
 * @returns Status line, if any.
 */
function searchStatus(query: string, status: DirectorySearchState["status"]) {
  if (query.trim().length === 1) return t("web.search.minimumLength");
  return status === "error" ? t("web.search.error") : undefined;
}

/**
 * Keeps directory records the search ranked, in rank order, or all of them without a query.
 *
 * @param records - Every record.
 * @param query - Search text.
 * @param ids - Ranked record IDs.
 * @returns Records to show.
 */
function ranked<T extends { id: number }>(
  records: readonly T[],
  query: string,
  ids: number[],
) {
  if (!query.trim()) return [...records];
  const byId = new Map(records.map((record) => [record.id, record]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** Data the `/products` loader returns. */
type ProductsData = {
  /** Ranked search matches. */
  directorySearch: DirectorySearchState;
  /** Every public product. */
  products: CatalogProduct[];
  /** Product types and their directory group. */
  productTypes: CatalogProductTypeSummary[];
};

/**
 * Products page: product types, or with `view=all` every product matching the filters.
 *
 * @param match - Loaded route.
 * @returns Markdown.
 */
export function productsPage({ loaderData, search }: MarkdownMatch) {
  const data = loaderData as ProductsData;
  const { view, ...catalogSearch } = parseCatalogProductsSearch(
    (search ?? {}) as Record<string, unknown>,
  );
  const title = `# ${t("web.navigation.products")}`;
  if (view !== "all") {
    const types = new Map(data.productTypes.map((type) => [type.slug, type]));
    const shown = [
      ...new Map(
        data.products.flatMap((product) => {
          const type = types.get(product.productTypeSlug);
          return type ? [[type.slug, type] as const] : [];
        }),
      ).values(),
    ]
      .map((type) => ({
        ...type,
        label: productTypeLabel(
          copy,
          type.slug as CatalogProduct["productTypeSlug"],
          type.name,
        ),
      }))
      .sort((left, right) =>
        left.label.localeCompare(right.label, DEFAULT_LOCALE),
      );
    /**
     * Lists product types as filter links.
     *
     * @param parts - Whether to list parts and accessories.
     * @returns Markdown list lines.
     */
    const typeLinks = (parts: boolean) =>
      shown
        .filter((type) => type.isPartOrAccessory === parts)
        .map(
          (type) =>
            `- ${link(type.label, `/products?type=${encodeURIComponent(type.slug)}&view=all`)}`,
        )
        .join("\n");
    const parts = typeLinks(true);
    return blocks(
      title,
      [
        `- ${link(t("web.catalog.allProducts"), "/products?view=all")}`,
        typeLinks(false),
      ]
        .filter(Boolean)
        .join("\n"),
      parts && `## ${t("web.catalog.partsAndAccessories")}`,
      parts,
    );
  }
  const query = catalogSearch.q ?? "";
  const rank = new Map(
    rankedDirectoryIds(data.directorySearch.items, new Set(["product"])).map(
      (id, index) => [id, index],
    ),
  );
  const filters = { ...filtersFromSearch(catalogSearch), query: "" };
  const products = data.products
    .filter(
      (product) =>
        matchesCatalogFilters(productFilterItem(product), filters) &&
        (!query.trim() || rank.has(product.id)),
    )
    .sort((left, right) =>
      query.trim()
        ? (rank.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
          (rank.get(right.id) ?? Number.MAX_SAFE_INTEGER)
        : 0,
    );
  return blocks(
    title,
    searchStatus(query, data.directorySearch.status),
    t("web.search.resultsCount", { count: products.length }),
    products.length ? productList(products) : t("web.search.noResults"),
    listExpiry(products.map((product) => liveImages(product.images)[0])),
  );
}

/** Data the product detail loader returns. */
type ProductData = {
  /** Public items of this product. */
  collectionItems: PublicUserCollectionItem[];
  /** The product. */
  product: CatalogProduct;
};

/**
 * Lists a product's measurements, as the page does for its type.
 *
 * @param product - Product.
 * @returns Labeled measurements.
 */
function specs(product: CatalogProduct): [string, Measurement | null][] {
  const weight: [string, Measurement | null] = [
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
 * Product detail page: details, every image, related parts and the collections that hold it.
 *
 * shortcut: slider magnet layouts, pen part roles and fountain-pen model details are left out; add them when agents need them.
 *
 * @param match - Loaded route.
 * @returns Markdown, or `undefined` for a private or unapproved product.
 */
export function productPage({ loaderData }: MarkdownMatch) {
  const { collectionItems, product } = loaderData as ProductData;
  // The loader already hides these from a signed-out viewer; this guards the formatter too.
  if (
    product.isPrivate ||
    product.isAdminPrivate ||
    product.approvalStatus !== "approved"
  )
    return undefined;
  /**
   * Formats one labeled detail line.
   *
   * @param label - Label text.
   * @param value - Markdown value; empty values are skipped.
   * @returns List line, or `undefined`.
   */
  const detail = (label: string, value: string | false | null | undefined) =>
    value ? `- ${label}: ${value}` : undefined;
  const isSlider = product.productTypeSlug === "slider";
  const included = (
    component: CatalogProduct["includedPlate"],
    fallback: TranslationKey,
  ) => (component ? link(component.name, productHref(component)) : t(fallback));
  const productLinks = product.productLinks
    .filter(({ isValid }) => isValid)
    .flatMap((entry) => externalHref(entry.url) ?? [])
    .map((href, index) =>
      link(
        t("web.action.visitProductPageNumbered", {
          name: product.name,
          number: index + 1,
        }),
        href,
      ),
    );
  return blocks(
    `# ${text(product.name)}`,
    userText(product.description),
    [
      detail(t("web.catalog.field.productType"), text(typeName(product))),
      detail(
        t("web.catalog.field.maker"),
        link(product.makerName, `/makers/${product.makerSlug}`),
      ),
      detail(
        copy("web.pens.field.aliases"),
        product.aliases.map(text).join(", "),
      ),
      detail(
        copy("web.pens.field.refillModel"),
        product.refillModel && text(product.refillModel),
      ),
      detail(t("web.catalog.field.productLinks"), productLinks.join(" · ")),
      detail(
        t("web.catalog.field.materials"),
        product.materials
          .map((entry) => materialLinks(entry.materials))
          .join("; "),
      ),
      detail(
        t("web.catalog.materialWeights.title"),
        product.materials
          .flatMap((entry) =>
            entry.weight
              ? `${materialLinks(entry.materials)}: ${formatMeasurement(entry.weight, "metric", DEFAULT_LOCALE)}`
              : [],
          )
          .join("; "),
      ),
      detail(
        t("web.catalog.field.finishOptions"),
        product.finishOptions
          .map((option) => text(finishName(option)))
          .join("; "),
      ),
      product.productTypeSlug === "spinner" &&
        detail(
          t("web.catalog.field.button"),
          text(product.compatibleButtonName ?? t("web.catalog.defaultButton")),
        ),
      product.productTypeSlug === "spinner" &&
        detail(
          t("web.catalog.field.bearing"),
          product.bearing && text(product.bearing),
        ),
      isSlider &&
        detail(
          t("web.slider.capability.label"),
          t(
            product.usesInserts
              ? "web.slider.capability.usesInserts"
              : "web.slider.capability.sliderBodyHoldsMagnets",
          ),
        ),
      isSlider &&
        detail(
          t("web.slider.relationship.plates"),
          included(
            product.includedPlate,
            "web.slider.relationship.includedPlates",
          ),
        ),
      isSlider &&
        product.usesInserts &&
        detail(
          t("web.slider.relationship.inserts"),
          included(
            product.includedInsert,
            "web.slider.relationship.includedInsert",
          ),
        ),
      ...specs(product).map(([key, value]) =>
        detail(
          copy(key),
          value && formatMeasurement(value, "metric", DEFAULT_LOCALE),
        ),
      ),
    ]
      .filter(Boolean)
      .join("\n"),
    imageSection(product.images, () =>
      t("web.resources.detail.imageAlt", { name: product.name }),
    ),
    product.compatibleParts.length > 0 &&
      blocks(
        `## ${copy("web.pens.compatibleParts.heading")}`,
        product.compatibleParts
          .map(
            (part) =>
              `- ${link(part.name, productHref(part))}${
                part.requiresCustomization
                  ? ` · ${t("web.pens.interchangeableParts.customization")}`
                  : ""
              }`,
          )
          .join("\n"),
      ).trimEnd(),
    product.refillOfferings.length > 0 &&
      blocks(
        `## ${copy("web.pens.refill.offerings")}`,
        product.refillOfferings
          .map(
            (offering) =>
              `- ${text(offering.tipSize)} · ${text(offering.tipStyle)} · ${text(offering.inkColor)}`,
          )
          .join("\n"),
      ).trimEnd(),
    product.productTypeSlug === "refill" &&
      blocks(
        `## ${copy("web.pens.refill.compatiblePens")}`,
        product.compatiblePens.length
          ? product.compatiblePens
              .map((pen) => `- ${link(pen.name, `/products/pen/${pen.slug}`)}`)
              .join("\n")
          : copy("web.pens.refill.noCompatiblePens"),
      ).trimEnd(),
    product.productTypeSlug !== "refill" &&
      collectionItems.length > 0 &&
      blocks(
        `## ${t("web.catalog.collectionsWithProduct")}`,
        collectionItemList(collectionItems),
        listExpiry(collectionItems.map(itemImage)),
      ).trimEnd(),
  );
}

/** Data the `/makers` loader returns. */
type MakersData = {
  /** Ranked search matches. */
  directorySearch: DirectorySearchState;
  /** Every public maker. */
  makers: PublicMakerSummary[];
};

/**
 * Lists makers or materials with their counts and lead image.
 *
 * @param records - Records in display order.
 * @param href - Builds a record's address.
 * @param image - Picks a record's lead image and what it shows.
 * @returns Markdown list lines.
 */
function directoryList<
  T extends {
    /** Public collection items. */
    collectionItemCount: number;
    /** Display name. */
    name: string;
    /** Public products. */
    productCount: number;
  },
>(
  records: readonly T[],
  href: (record: T) => string,
  image: (record: T) => [MarkdownImage | undefined, string],
) {
  return records
    .map((record) =>
      [
        `- ${link(record.name, href(record))}`,
        t("web.makers.productCount", { count: record.productCount }),
        t("web.makers.collectionItemCount", {
          count: record.collectionItemCount,
        }),
        leadImage(...image(record)),
      ]
        .filter(Boolean)
        .join(" · "),
    )
    .join("\n");
}

/**
 * Makers directory: popular makers, then every maker or the search matches.
 *
 * @param match - Loaded route.
 * @returns Markdown.
 */
export function makersPage({ loaderData, search }: MarkdownMatch) {
  const data = loaderData as MakersData;
  const query =
    parseDirectorySearch((search ?? {}) as Record<string, unknown>).q ?? "";
  const makers = ranked(
    data.makers,
    query,
    rankedDirectoryIds(data.directorySearch.items, new Set(["maker"])),
  ).sort((left, right) =>
    query.trim() ? 0 : left.name.localeCompare(right.name, DEFAULT_LOCALE),
  );
  const popular = [...makers]
    .sort(
      (left, right) =>
        right.collectionItemCount - left.collectionItemCount ||
        left.name.localeCompare(right.name, DEFAULT_LOCALE, {
          sensitivity: "base",
        }),
    )
    .slice(0, 8);
  /**
   * Picks a maker's lead image.
   *
   * @param maker - Maker.
   * @returns Lead image and what it shows.
   */
  const image = (
    maker: PublicMakerSummary,
  ): [MarkdownImage | undefined, string] => [
    liveImages(maker.images)[0],
    t("web.makers.imageAlt", { name: maker.name }),
  ];
  return blocks(
    `# ${t("web.navigation.makers")}`,
    t("web.makers.directoryDescription"),
    searchStatus(query, data.directorySearch.status),
    popular.length > 0 &&
      blocks(
        `## ${t("web.makers.popular")}`,
        popular
          .map((maker) => `- ${link(maker.name, `/makers/${maker.slug}`)}`)
          .join("\n"),
      ).trimEnd(),
    makers.length
      ? directoryList(makers, (maker) => `/makers/${maker.slug}`, image)
      : t("web.makers.empty"),
    listExpiry(makers.map((maker) => image(maker)[0])),
  );
}

/**
 * Maker detail page: profile, every image, and all public products and collection items.
 *
 * @param match - Loaded route.
 * @returns Markdown.
 */
export function makerPage({ loaderData }: MarkdownMatch) {
  const maker = loaderData as PublicMakerPage;
  const website = externalHref(maker.rootUrl);
  return blocks(
    `# ${text(maker.name)}`,
    t("web.makers.detailDescription", { name: text(maker.name) }),
    userText(maker.description),
    website && link(t("web.makers.visitWebsite"), website),
    imageSection(maker.images, () =>
      t("web.makers.imageAlt", { name: maker.name }),
    ),
    `## ${t("web.makers.products")}`,
    maker.products.length
      ? productList(maker.products)
      : t("web.makers.noProducts"),
    `## ${t("web.makers.collectionItems")}`,
    maker.collectionItems.length
      ? collectionItemList(maker.collectionItems)
      : t("web.makers.noCollectionItems"),
    listExpiry([
      ...maker.products.map((product) => liveImages(product.images)[0]),
      ...maker.collectionItems.map(itemImage),
    ]),
  );
}

/** Data the `/materials` loader returns. */
type MaterialsData = {
  /** Ranked search matches. */
  directorySearch: DirectorySearchState;
  /** Every material and its public counts. */
  materials: PublicMaterialSummary[];
};

/**
 * Materials directory: popular materials, then every material by initial, or the search matches.
 *
 * @param match - Loaded route.
 * @returns Markdown.
 */
export function materialsPage({ loaderData, search }: MarkdownMatch) {
  const data = loaderData as MaterialsData;
  const query =
    parseDirectorySearch((search ?? {}) as Record<string, unknown>).q ?? "";
  const materials = ranked(
    data.materials,
    query,
    rankedDirectoryIds(
      data.directorySearch.items,
      new Set(["material"]),
      new Set(["material_detail"]),
    ),
  );
  /**
   * Picks a material's lead image.
   *
   * @param material - Material.
   * @returns Lead image and what it shows.
   */
  const image = (
    material: PublicMaterialSummary,
  ): [MarkdownImage | undefined, string] => [
    material.leadImage ?? undefined,
    t("web.materials.image.alt", { name: material.name }),
  ];
  /**
   * Lists materials with counts.
   *
   * @param records - Materials.
   * @returns Markdown list lines.
   */
  const list = (records: readonly PublicMaterialSummary[]) =>
    records
      .map((material) =>
        [
          `- ${link(material.name, `/materials/${material.slug}`)}`,
          t("web.materials.count.products", { count: material.productCount }),
          t("web.materials.count.collectionItems", {
            count: material.collectionItemCount,
          }),
          leadImage(...image(material)),
        ]
          .filter(Boolean)
          .join(" · "),
      )
      .join("\n");
  const popular = sortPopularMaterials(materials).slice(0, 8);
  return blocks(
    `# ${t("web.materials.directory.title")}`,
    t("web.materials.directory.description"),
    searchStatus(query, data.directorySearch.status),
    popular.length > 0 &&
      blocks(
        `## ${t("web.materials.directory.popular")}`,
        popular
          .map(
            (material) =>
              `- ${link(material.name, `/materials/${material.slug}`)}`,
          )
          .join("\n"),
      ).trimEnd(),
    materials.length
      ? groupMaterials(materials)
          .map(([initial, records]) =>
            blocks(
              `## ${initial === "Other" ? t("web.materials.directory.other") : initial}`,
              list(records),
            ).trimEnd(),
          )
          .join("\n\n")
      : t("web.materials.directory.empty"),
    listExpiry(materials.map((material) => image(material)[0])),
  );
}

/**
 * Material or alloy page: counts, every image, alloys and grades, description,
 * and all public products and collection items.
 *
 * @param match - Loaded route.
 * @returns Markdown.
 */
export function materialPage({ loaderData }: MarkdownMatch) {
  const material = loaderData as PublicMaterialPage;
  const name = material.specific?.name ?? material.name;
  const specifics = new Map(
    material.specifics.map((specific) => [specific.id, specific.name]),
  );
  return blocks(
    `# ${text(name)}`,
    material.specific && link(material.name, `/materials/${material.slug}`),
    [
      t("web.materials.count.products", { count: material.productCount }),
      t("web.materials.count.collectionItems", {
        count: material.collectionItemCount,
      }),
    ].join(" · "),
    imageSection(material.images, (image) =>
      t("web.materials.image.alt", {
        name:
          (image.materialSpecificId &&
            specifics.get(image.materialSpecificId)) ||
          name,
      }),
    ) ?? (material.specific ? t("web.materials.specific.noImages") : undefined),
    material.specifics.length > 0 &&
      blocks(
        `## ${t("web.materials.specific.title")}`,
        material.specifics
          .map(
            (specific) =>
              `- ${link(specific.name, `/materials/${material.slug}/${specific.slug}`)}`,
          )
          .join("\n"),
      ).trimEnd(),
    userText(material.description),
    `## ${t("web.materials.detail.products")}`,
    material.products.length
      ? productList(material.products)
      : t(
          material.specific
            ? "web.materials.specific.noProducts"
            : "web.materials.detail.noProducts",
        ),
    `## ${t("web.materials.detail.collectionItems")}`,
    material.collectionItems.length
      ? collectionItemList(material.collectionItems)
      : t(
          material.specific
            ? "web.materials.specific.noCollectionItems"
            : "web.materials.detail.noCollectionItems",
        ),
    listExpiry([
      ...material.products.map((product) => liveImages(product.images)[0]),
      ...material.collectionItems.map(itemImage),
    ]),
  );
}
