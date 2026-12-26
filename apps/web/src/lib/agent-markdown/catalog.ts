import type {
  CatalogFinishOption,
  CatalogProduct,
  CatalogProductTypeSummary,
  CatalogTerminologyAlias,
  ProductMaterialComponent,
  PublicMakerSummary,
  PublicMaterialSummary,
  PublicUserCollectionItem,
  SliderMagnetConfiguration,
} from "@package/services";
import {
  getPenPartRoles,
  penPartInterchangeabilityKeys,
} from "@package/services/catalog-terminology";
import { sliderMagnetLayoutDetails } from "@package/services/constants";
import { formatMeasurement } from "@package/services/measurements";
import {
  DEFAULT_LOCALE,
  type TranslationKey,
} from "@pocket-trash/localizations";
import { finishOptionLabel } from "@/lib/catalog";
import type { PublicMakerPage } from "@/lib/catalog-api";
import {
  catalogProductTypeLabel,
  formatCatalogCopy,
  productTypeLabel,
} from "@/lib/catalog-copy";
import {
  compatiblePartsByType,
  directoryProductTypes,
  filterDirectoryProducts,
  popularMakers,
  productSpecs,
  searchedRecords,
} from "@/lib/catalog-directory";
import {
  filtersFromSearch,
  parseCatalogProductsSearch,
} from "@/lib/catalog-filters";
import { catalogTypeDisplayLabel } from "@/lib/catalog-search";
import {
  type DirectorySearchState,
  parseDirectorySearch,
  rankedDirectoryIds,
} from "@/lib/directory-search";
import type { PublicMaterialPage } from "@/lib/materials";
import { groupMaterials, sortPopularMaterials } from "@/lib/materials";
import {
  fountainPenModelFacts,
  type NibModelChoice,
} from "@/pages/fountain-pen-model-details";
import type { FountainPenOptions } from "@/pages/fountain-pen-model-fields";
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
export const copy = (
  key: string,
  values: Readonly<Record<string, unknown>> = {},
) => formatCatalogCopy(key, values, DEFAULT_LOCALE);

/**
 * Names a record's type with its maker's preferred term, as directory cards do.
 *
 * @param record - Product or collection item.
 * @param aliases - Maker-preferred type names.
 * @returns Display name.
 */
export const aliasedTypeName = (
  record: Pick<
    CatalogProduct,
    "makerId" | "productTypeName" | "productTypeSlug"
  >,
  aliases: CatalogTerminologyAlias[],
) =>
  catalogTypeDisplayLabel(
    {
      activeTypeLabel: productTypeLabel(
        copy,
        record.productTypeSlug,
        record.productTypeName,
      ),
      makerId: record.makerId,
      productTypeSlug: record.productTypeSlug,
    },
    aliases,
  );

/**
 * Names a product's type as the page does.
 *
 * @param product - Product with its type.
 * @param product.productTypeName - Stored type name.
 * @param product.productTypeSlug - Type slug.
 * @returns Display name.
 */
export function typeName(
  product: Pick<CatalogProduct, "productTypeName" | "productTypeSlug">,
) {
  return catalogProductTypeLabel(
    copy,
    product.productTypeSlug,
    product.productTypeName,
  );
}

/**
 * Names a pen part's roles, with the shared-part note when it has several.
 *
 * @param part - Product or part with its type and authored roles.
 * @returns Role labels, empty for other products.
 */
function partRoles(part: Parameters<typeof getPenPartRoles>[0]) {
  const roles = getPenPartRoles(part).map((role) =>
    copy(
      `catalog.penPartRoles.${penPartInterchangeabilityKeys[`pen-${role}`]}`,
    ),
  );
  return roles.length > 1
    ? [...roles, copy("web.pens.partRoles.samePart")]
    : roles;
}

/**
 * Links pen parts with their roles.
 *
 * @param parts - Linked parts.
 * @returns Links separated by semicolons, or an empty string.
 */
function partLinks(parts: CatalogProduct["actuatedMechanisms"] = []) {
  return parts
    .map((part) =>
      [link(part.name, productHref(part)), ...partRoles(part)].join(" · "),
    )
    .join("; ");
}

/**
 * Builds a product's address.
 *
 * @param product - Product slugs.
 * @param product.productTypeSlug - Type slug.
 * @param product.slug - Product slug.
 * @returns Site path.
 */
export const productHref = (product: {
  /** Type slug. */
  productTypeSlug: string;
  /** Product slug. */
  slug: string;
}) => `/products/${product.productTypeSlug}/${product.slug}`;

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
export const materialLinks = (materials: ProductMaterialComponent[]) =>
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
export function finishName(option: CatalogFinishOption) {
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
 * @param label - Names a product's type.
 * @returns Markdown list lines.
 */
function productList(
  products: readonly CatalogProduct[],
  label: (product: CatalogProduct) => string = typeName,
) {
  return products
    .map((product) =>
      [
        `- ${link(product.name, productHref(product))}`,
        text(
          t("web.makers.productMakerAttribution", {
            maker: product.makerName,
            productType: label(product),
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
export function owner(item: PublicUserCollectionItem) {
  if (!item.ownerIsProfilePublic) return t("web.profiles.privateUser");
  return item.ownerUsername ? text(item.ownerUsername) : undefined;
}

/**
 * Picks the image a collection item card shows: its own, then the product's.
 *
 * @param item - Public collection item.
 * @returns Lead image, if any.
 */
export const itemImage = (item: PublicUserCollectionItem) =>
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
export function searchStatus(
  query: string,
  status: DirectorySearchState["status"],
) {
  if (query.trim().length === 1) return t("web.search.minimumLength");
  return status === "error" ? t("web.search.error") : undefined;
}

/** Data the `/products` loader returns. */
type ProductsData = {
  /** Maker-preferred type names. */
  aliases: CatalogTerminologyAlias[];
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
    const shown = directoryProductTypes(
      data.products,
      data.productTypes,
      (slug, name) => productTypeLabel(copy, slug, name),
      DEFAULT_LOCALE,
    );
    /**
     * Lists product types as filter links.
     *
     * @param parts - Whether to list parts and accessories.
     * @returns Markdown list lines.
     */
    const typeLinks = (parts: boolean) =>
      shown
        .filter((type) => type.productType.isPartOrAccessory === parts)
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
  const products = filterDirectoryProducts(
    data.products,
    data.directorySearch,
    filtersFromSearch(catalogSearch),
    query,
  );
  return blocks(
    title,
    searchStatus(query, data.directorySearch.status),
    t("web.search.resultsCount", { count: products.length }),
    products.length
      ? productList(products, (product) =>
          aliasedTypeName(product, data.aliases),
        )
      : t("web.search.noResults"),
    listExpiry(products.map((product) => liveImages(product.images)[0])),
  );
}

/** Data the product detail loader returns. */
type ProductData = {
  /** Public items of this product. */
  collectionItems: PublicUserCollectionItem[];
  /** Canonical labels for fountain-pen and nib facts. */
  fountainPenOptions?: FountainPenOptions;
  /** Public nib identities used by explicit compatibility links. */
  nibModels?: NibModelChoice[];
  /** The product. */
  product: CatalogProduct;
};

/**
 * Product detail page: details, every image, related parts and the collections that hold it.
 *
 * @param match - Loaded route.
 * @returns Markdown, or `undefined` for a private or unapproved product.
 */
export function productPage({ loaderData }: MarkdownMatch) {
  const {
    collectionItems,
    fountainPenOptions,
    nibModels = [],
    product,
  } = loaderData as ProductData;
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
  /**
   * Links an included part, or names the fallback when there is none.
   *
   * @param component - Included part.
   * @param fallback - Text for no part.
   * @returns Link or text.
   */
  const included = (
    component: CatalogProduct["includedPlate"],
    fallback: TranslationKey,
  ) => (component ? link(component.name, productHref(component)) : t(fallback));
  const unknown = copy("web.slider.magnet.state.unknown");
  const model = fountainPenModelFacts(
    product,
    fountainPenOptions,
    copy,
    (ids) => ({
      markdown:
        ids
          .map((id) => {
            const nib = nibModels.find((entry) => entry.id === id);
            return nib ? link(nib.name, `/products/nib/${nib.slug}`) : unknown;
          })
          .join(", ") || unknown,
    }),
  );
  /**
   * Formats a model fact: nib links as built, anything else escaped.
   *
   * @param value - Fact value.
   * @returns Markdown.
   */
  const fact = (
    value:
      | string
      | number
      | {
          /** Built nib links. */
          markdown: string;
        },
  ) => (typeof value === "object" ? value.markdown : text(String(value)));
  const layout =
    product.magnetLayout && sliderMagnetLayoutDetails[product.magnetLayout];
  /**
   * Formats one magnet side as ordered grades.
   *
   * @param values - Row-major grade values.
   * @returns Grades.
   */
  const side = (values: SliderMagnetConfiguration["sideA"]) =>
    values
      .map((grade) => grade ?? copy("web.slider.magnet.state.empty"))
      .join(" · ");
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
      detail(
        t("web.catalog.field.productType"),
        text([typeName(product), ...partRoles(product)].join(" · ")),
      ),
      detail(
        copy("web.pens.actuation.operates"),
        partLinks(product.actuatedMechanisms),
      ),
      detail(
        copy("web.pens.actuation.operatedBy"),
        partLinks(product.actuatingParts),
      ),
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
      layout &&
        detail(
          copy("web.slider.layout.label"),
          `${copy("web.slider.layout.option", {
            count: layout.clickCount,
            layout: layout.label,
          })}. ${copy("web.slider.layout.help", {
            clicks: layout.clickCount,
            columns: layout.columnCount,
            layout: layout.label,
            rows: layout.rowCount,
            slots: layout.slotsPerSide,
          })}`,
        ),
      product.magnetConfiguration &&
        detail(
          copy("web.slider.magnet.configuration"),
          [
            `${copy("web.slider.magnet.halfA")}: ${side(product.magnetConfiguration.sideA)}`,
            product.magnetConfiguration.sideB &&
              `${copy("web.slider.magnet.halfB")}: ${side(product.magnetConfiguration.sideB)}`,
          ]
            .filter(Boolean)
            .join("; "),
        ),
      ...productSpecs(product).map(([key, value]) =>
        detail(
          copy(key),
          value && formatMeasurement(value, "metric", DEFAULT_LOCALE),
        ),
      ),
    ]
      .filter(Boolean)
      .join("\n"),
    model &&
      blocks(
        `## ${copy(product.fountainPen ? "web.fountainPen.bodyAndCapabilities" : "web.nib.specification")}`,
        model.details
          .map(([key, value]) => detail(copy(key), fact(value)))
          .filter(Boolean)
          .join("\n"),
        ...model.sections.map((section) =>
          blocks(
            `### ${text(section.name)}`,
            [
              `- ${copy("web.nib.mountingInterface")}: ${fact(section.mount)}`,
              `- ${copy("web.fountainPen.includedNib")}: ${fact(section.includedNib)}`,
              `- ${copy("web.fountainPen.compatibleNibModels")}: ${fact(section.compatibleNibModels)}`,
            ].join("\n"),
          ).trimEnd(),
        ),
      ).trimEnd(),
    imageSection(product.images, () =>
      t("web.resources.detail.imageAlt", { name: product.name }),
    ),
    product.compatibleParts.length > 0 &&
      blocks(
        `## ${copy("web.pens.compatibleParts.heading")}`,
        ...[...compatiblePartsByType(product.compatibleParts)].map(
          ([type, parts]) =>
            blocks(
              `### ${catalogProductTypeLabel(copy, type, copy(`web.pens.productType.${penPartInterchangeabilityKeys[type]}`))}`,
              parts
                .map((part) =>
                  [
                    `- ${link(part.name, productHref(part))}`,
                    ...partRoles(part),
                    (part.actuatedMechanisms?.length ?? 0) > 0 &&
                      `${copy("web.pens.actuation.operates")}: ${partLinks(part.actuatedMechanisms)}`,
                    part.requiresCustomization &&
                      t("web.pens.interchangeableParts.customization"),
                  ]
                    .filter(Boolean)
                    .join(" · "),
                )
                .join("\n"),
            ).trimEnd(),
        ),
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
 * Makers directory: popular makers, then every maker or the search matches.
 *
 * @param match - Loaded route.
 * @returns Markdown.
 */
export function makersPage({ loaderData, search }: MarkdownMatch) {
  const data = loaderData as MakersData;
  const query =
    parseDirectorySearch((search ?? {}) as Record<string, unknown>).q ?? "";
  const makers = searchedRecords(
    data.makers,
    query,
    rankedDirectoryIds(data.directorySearch.items, new Set(["maker"])),
  ).sort((left, right) =>
    query.trim() ? 0 : left.name.localeCompare(right.name, DEFAULT_LOCALE),
  );
  const popular = popularMakers(makers);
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
      ? makers
          .map((maker) =>
            [
              `- ${link(maker.name, `/makers/${maker.slug}`)}`,
              t("web.makers.productCount", { count: maker.productCount }),
              t("web.makers.collectionItemCount", {
                count: maker.collectionItemCount,
              }),
              leadImage(...image(maker)),
            ]
              .filter(Boolean)
              .join(" · "),
          )
          .join("\n")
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
  const { maker } = loaderData as {
    /** Public maker profile. */
    maker: PublicMakerPage;
  };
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
  const materials = searchedRecords(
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
