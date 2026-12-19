import type {
  CollectionItemStatusTrendItem,
  PublicActivityTrends,
  PublicCollectionLifecycleTrends,
  PublicCollectionStatusTrends,
  PublicPenRefillTrends,
  PublicSliderTrends,
  PublicSpinnerTrends,
  PublicStatusProductTrendValue,
  PublicUserCollectionItem,
} from "@package/services";
import type { CollectionItemStatusSearch } from "@package/services/catalog-terminology";
import {
  DEFAULT_LOCALE,
  type TranslationKey,
} from "@pocket-trash/localizations";
import { penRefillTrendChartValues } from "@/components/pen-refill-trend-visualization";
import { spinnerTrendChartValues } from "@/components/spinner-trend-visualization";
import { catalogProductTypeLabel, formatCatalogCopy } from "@/lib/catalog-copy";
import {
  type CatalogTrendsSearch,
  parseCatalogTrendsSearch,
} from "@/lib/catalog-filters";
import {
  makerProductHref,
  materialTrendHref,
  materialTrendLabel,
  type PublicTrendsSource,
  scopePublicTrends,
  sliderMetricLabelKeys,
  spinnerMetricLabelKeys,
  statusLabelKeys,
  statusTrendCounts,
} from "@/lib/public-trends";
import { summarizeUserTrends } from "@/lib/user-trends";
import { blocks, t } from "./format";
import type { MarkdownMatch } from "./pages";

/** Data the `/trends` loader returns. */
type PublicTrendsData = Omit<PublicTrendsSource, "trends"> & {
  /** Catalog and collection activity for the selected range. */
  activityTrends: PublicActivityTrends;
  /** Exact public catalog-product counts. */
  catalogTrends: PublicTrendsSource["trends"];
  /** Acquisitions and departures for the selected range and filters. */
  lifecycleTrends: PublicCollectionLifecycleTrends | null;
  /** Compatible Pen and standalone Refill counts. */
  penRefillTrends: PublicPenRefillTrends | null;
  /** Slider characteristics. */
  sliderTrends: PublicSliderTrends | null;
  /** Spinner characteristics. */
  spinnerTrends: PublicSpinnerTrends | null;
  /** Public items with statuses. */
  statusItems: CollectionItemStatusTrendItem[];
  /** Anonymous app-wide status totals. */
  statusTrends: PublicCollectionStatusTrends | null;
};

/** Data the `/users/$username/trends` loader returns. */
type PersonalTrendsData = {
  /** The owner's public collections. */
  collections: unknown[];
  /** The owner's public items. */
  items: PublicUserCollectionItem[];
  /** The owner's public items with statuses. */
  statusItems: CollectionItemStatusTrendItem[];
  /** Public username. */
  username: string | null;
};

/** Labels for each time range. */
const rangeLabelKeys: Record<
  NonNullable<CatalogTrendsSearch["range"]>,
  TranslationKey
> = {
  "30-days": "web.trends.range30Days",
  "6-months": "web.trends.range6Months",
  all: "web.trends.rangeAll",
  week: "web.trends.rangeWeek",
  year: "web.trends.rangeYear",
};

/** Formats a generation date as the page does. */
const updated = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
  dateStyle: "medium",
});

/** Formats a chart period as the page does. */
const period = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
  dateStyle: "medium",
  timeZone: "UTC",
});

/** Formats a status count as the page does. */
const numbers = new Intl.NumberFormat(DEFAULT_LOCALE);

/**
 * Keeps a value from breaking a table row.
 *
 * @param value - Cell text or number.
 * @returns Escaped cell text.
 */
function cell(value: string | number) {
  return String(value)
    .replace(/\|/gu, "\\|")
    .replace(/[\r\n]+/gu, " ");
}

/**
 * Keeps a stored name from adding Markdown structure: one line, with link, HTML and leading block markers escaped.
 *
 * @param value - Name from the catalog or a collection.
 * @returns Literal Markdown text.
 */
function text(value: string) {
  return value
    .replace(/[\r\n]+/gu, " ")
    .replace(/[\\[\]<>]/gu, "\\$&")
    .replace(/^([#>+*-])/u, "\\$1")
    .replace(/^(\d+)([.)])/u, "$1\\$2");
}

/**
 * Builds a Markdown table.
 *
 * @param headings - Column headings.
 * @param rows - Rows of cells.
 * @returns Markdown table.
 */
function table(headings: string[], rows: (string | number)[][]) {
  return [
    `| ${headings.map(cell).join(" | ")} |`,
    `| ${headings.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
  ].join("\n");
}

/**
 * Builds a table, preceded by the page chart's rows when the chart groups the rows after the eighth into Other.
 *
 * @param headings - Column headings.
 * @param rows - Rows, largest first, with the charted count in the second column.
 * @returns Markdown.
 */
function withChart(headings: string[], rows: (string | number)[][]) {
  if (rows.length <= 8) return table(headings, rows);
  const other = rows
    .slice(8)
    .reduce<number>((sum, row) => sum + Number(row[1]), 0);
  return [
    table(
      [headings[0] ?? "", headings[1] ?? ""],
      [
        ...rows.slice(0, 8).map((row) => [row[0] ?? "", row[1] ?? ""]),
        [t("web.trends.other"), other],
      ],
    ),
    `#### ${t("web.trends.exactValues")}`,
    table(headings, rows),
  ].join("\n\n");
}

/**
 * Links a label when it has a destination.
 *
 * @param label - Link text.
 * @param href - Destination, if any.
 * @returns Markdown link or plain text.
 */
function link(label: string, href: string | undefined) {
  return href ? `[${text(label)}](${href})` : text(label);
}

/**
 * Shows a withheld value as hidden, never as zero.
 *
 * @param count - Count, or `null` when withheld.
 * @returns Count or the hidden label.
 */
function shown(count: number | null) {
  return count ?? t("web.trends.suppressed");
}

/**
 * Names a product type as the page does.
 *
 * @param name - Canonical product type name.
 * @returns Display name.
 */
function typeLabel(name: string) {
  return catalogProductTypeLabel(
    (key, values = {}) => formatCatalogCopy(key, values, DEFAULT_LOCALE),
    undefined,
    name,
  );
}

/**
 * Formats the "last updated" line of a generation.
 *
 * @param generatedAt - When the generation was made.
 * @returns Line.
 */
function lastUpdated(generatedAt: Date) {
  return t("web.trends.lastUpdated", { date: updated.format(generatedAt) });
}

/**
 * Builds a trends Markdown address with some filters changed, as the page's controls do.
 *
 * @param path - Trends page path.
 * @param filters - Current filters.
 * @param change - Filters to set or clear.
 * @returns Address.
 */
function trendsHref(
  path: string,
  filters: CatalogTrendsSearch,
  change: Partial<CatalogTrendsSearch>,
) {
  const query = new URLSearchParams();
  // Parsing puts the keys in the router's order, so it doesn't redirect to reorder them.
  for (const [key, value] of Object.entries(
    parseCatalogTrendsSearch({ ...filters, ...change }),
  ))
    if (value !== undefined) query.set(key, String(value));
  const search = query.toString();
  // `.md` keeps agents that rely on the suffix in Markdown.
  return search ? `${path}.md?${search}` : `${path}.md`;
}

/**
 * Names the active filters, so scoped numbers are not read as site-wide.
 *
 * @param filters - Current filters.
 * @param names - Names for the selected IDs, when the loaded data has them.
 * @param names.productType - Product type name.
 * @param names.material - Material name.
 * @param names.materialSpecific - Specific material name.
 * @param names.maker - Maker name.
 * @param names.product - Product name.
 * @returns One line, or `undefined` when no filter is set.
 */
function filterLine(
  filters: CatalogTrendsSearch,
  names: {
    /** Product type name. */
    productType?: string;
    /** Material name. */
    material?: string;
    /** Specific material name. */
    materialSpecific?: string;
    /** Maker name. */
    maker?: string;
    /** Product name. */
    product?: string;
  },
) {
  const parts = (
    [
      ["web.trends.productType", filters.productTypeId, names.productType],
      ["web.trends.material", filters.materialId, names.material],
      [
        "web.trends.materialSpecific",
        filters.materialSpecificId,
        names.materialSpecific,
      ],
      ["web.trends.maker", filters.makerId, names.maker],
      ["web.trends.product", filters.productId, names.product],
    ] as const
  ).flatMap(([key, id, name]) =>
    id === undefined ? [] : [`${t(key)}: ${name ? text(name) : `#${id}`}`],
  );
  if (filters.status)
    parts.push(
      `${t("web.collectionItemStatusTrends.status")}: ${t(statusLabelKeys[filters.status])}`,
    );
  return parts.length ? parts.join(" · ") : undefined;
}

/**
 * Formats a time series as a table of periods.
 *
 * @param periods - Period starts.
 * @param series - Column name and counts per period.
 * @param empty - What each column shows when there are no periods.
 * @returns Table, or one line of `empty` values when there are no periods.
 */
function timeSeries(
  periods: Date[],
  series: [name: string, counts: (number | null)[]][],
  empty: string,
) {
  if (periods.length === 0)
    return series.map(([name]) => `${name}: ${empty}`).join(" · ");
  return table(
    [t("web.trends.activityDate"), ...series.map(([name]) => name)],
    periods.map((start, index) => [
      period.format(start),
      ...series.map(([, counts]) => shown(counts[index] ?? null)),
    ]),
  );
}

/**
 * Formats status counts and the items of the selected status.
 *
 * @param input - Status data.
 * @param input.items - Public items with statuses.
 * @param input.selected - Status in the address, if any.
 * @param input.totals - App-wide totals, on the public trends page only.
 * @param input.href - Address that selects a status.
 * @returns Markdown section.
 */
function statusSection({
  href,
  items,
  selected,
  totals,
}: {
  /**
   * Builds the address that selects a status.
   *
   * @param status - Status to select.
   * @returns Address.
   */
  href: (status: CollectionItemStatusSearch) => string;
  /** Public items with statuses. */
  items: CollectionItemStatusTrendItem[];
  /** Status in the address, if any. */
  selected?: CollectionItemStatusSearch;
  /** App-wide totals, on the public trends page only. */
  totals?: PublicCollectionStatusTrends | null;
}) {
  const appWide = totals !== undefined;
  const counts = statusTrendCounts(items, totals?.values ?? []);
  const results = items.filter(
    (item) => selected && item.statuses.includes(selected),
  );
  const products: PublicStatusProductTrendValue[] = (
    totals?.productValues ?? []
  ).filter((product) => product.status === selected);
  return blocks(
    `## ${t("web.collectionItemStatusTrends.title")}`,
    t("web.collectionItemStatusTrends.overlap"),
    t(
      appWide
        ? "web.collectionItemStatusTrends.privacy"
        : "web.collectionItemStatusTrends.publicOnly",
    ),
    appWide || counts.some(({ count }) => count > 0)
      ? table(
          [
            t("web.collectionItemStatusTrends.status"),
            t("web.collectionItemStatusTrends.assignments"),
            ...(appWide ? [t("web.collectionItemMetadata.public")] : []),
          ],
          counts.map((value) => [
            link(t(statusLabelKeys[value.status]), href(value.status)),
            // Below the threshold the service drops the app-wide total; the public count is not it.
            appWide && !value.approximate
              ? t("web.trends.suppressed")
              : `${value.approximate ? "≈ " : ""}${numbers.format(value.count)}`,
            ...(appWide ? [numbers.format(value.publicCount)] : []),
          ]),
        )
      : t("web.collectionItemStatusTrends.empty"),
    totals === null && t("web.trends.collectionItemsError"),
    totals && lastUpdated(totals.generatedAt),
    totals?.stale && t("web.trends.collectionItemsStale"),
    selected &&
      blocks(
        `### ${t("web.collectionItemStatusTrends.results", {
          status: t(statusLabelKeys[selected]),
        })}`,
        appWide &&
          t("web.collectionItemStatusTrends.exactPublicCount", {
            count: numbers.format(results.length),
          }),
        appWide && t("web.collectionItemStatusTrends.publicOnly"),
        results.length
          ? results
              .map((item) =>
                item.current
                  ? `- ${link(item.name, `/collections/${item.ownerUserId}/${item.collectionId}/${item.collectionItemId}`)}`
                  : `- ${text(item.name)}: ${t("web.collectionItemStatusTrends.soldNoPublicPage")}`,
              )
              .join("\n")
          : t("web.collectionItemStatusTrends.empty"),
        products.length > 0 &&
          blocks(
            `#### ${t("web.collectionItemStatusTrends.anonymousProducts")}`,
            products
              .map(
                (product) =>
                  `- ${link(product.productName, `/products/${product.productTypeSlug}/${product.productSlug}`)}: ${t(
                    "web.collectionItemStatusTrends.anonymousProductCount",
                    {
                      count: numbers.format(product.approximateItemCount),
                      product: text(product.productName),
                    },
                  )} · ${t("web.trends.collectors")}: ${numbers.format(product.contributorCountBand)}–${numbers.format(product.contributorCountBand + 4)}`,
              )
              .join("\n"),
          ).trimEnd(),
      ).trimEnd(),
  ).trimEnd();
}

/**
 * Formats Spinner or Slider characteristics for the selected product type.
 *
 * @param trends - Characteristics.
 * @param keys - Section copy and metric labels.
 * @param keys.title - Section heading.
 * @param keys.description - Section description.
 * @param keys.suppressed - Note for withheld values.
 * @param keys.privacy - Privacy note.
 * @param keys.metrics - Metric labels.
 * @returns Markdown section.
 */
function detailSection(
  trends: PublicSpinnerTrends | PublicSliderTrends,
  keys: {
    /** Section heading. */
    title: TranslationKey;
    /** Section description. */
    description: TranslationKey;
    /** Note for withheld values. */
    suppressed: TranslationKey;
    /** Privacy note. */
    privacy: TranslationKey;
    /** Metric labels. */
    metrics: Record<string, TranslationKey>;
  },
) {
  const measurement = new Intl.NumberFormat(DEFAULT_LOCALE, {
    maximumFractionDigits: 6,
  });
  const decimal = new Intl.NumberFormat(DEFAULT_LOCALE, {
    maximumFractionDigits: 1,
  });
  return blocks(
    `## ${t(keys.title)}`,
    t(keys.description),
    trends.trends.length === 0 && t("web.trends.empty"),
    ...trends.trends.map((trend) =>
      blocks(
        `### ${t(keys.metrics[trend.metric] as TranslationKey)}`,
        t("web.trends.coverage", {
          coverage: decimal.format(trend.coveragePercent),
        }),
        // Past eight values the page's chart groups them into ranges or Other.
        trend.values.length > 8 &&
          table(
            [
              t("web.trends.value"),
              t("web.trends.catalogProducts"),
              t("web.trends.approximateItems"),
            ],
            spinnerTrendChartValues(
              trend,
              DEFAULT_LOCALE,
              t("web.trends.other"),
            ).map((value) => [
              text(value.label),
              value.catalogCount,
              shown(value.collectionCount),
            ]),
          ),
        trend.values.length > 8 && `#### ${t("web.trends.exactValues")}`,
        trend.values.length > 0 &&
          table(
            [
              t("web.trends.value"),
              t("web.trends.catalogProducts"),
              t("web.trends.approximateItems"),
            ],
            trend.values.map((value) => [
              value.numericValue === null
                ? text(value.label)
                : `${measurement.format(value.numericValue)} ${trend.unit}`,
              value.catalogCount,
              shown(value.collectionCount),
            ]),
          ),
        trend.hasSuppressedCollectionValues && t(keys.suppressed),
      ).trimEnd(),
    ),
    t(keys.privacy),
  ).trimEnd();
}

/**
 * Formats a privacy-safe snapshot section.
 *
 * @param input - Section data and copy.
 * @param input.title - Section heading.
 * @param input.snapshot - Generation, or `null` when unavailable.
 * @param input.empty - Whether the filters leave no rows.
 * @param input.keys - Status messages.
 * @param input.keys.stale - Out-of-date note.
 * @param input.keys.error - Unavailable message.
 * @param input.keys.empty - Empty message.
 * @param input.keys.suppressedEmpty - Message when every row is withheld.
 * @param input.keys.privacy - Privacy note.
 * @param input.keys.suppressed - Note when some rows are withheld.
 * @param input.body - Tables, when there are rows.
 * @returns Markdown section.
 */
function snapshotSection({
  body,
  empty,
  keys,
  snapshot,
  title,
}: {
  /** Section heading. */
  title: string;
  /** Generation, or `null` when unavailable. */
  snapshot: {
    /** When it was made. */
    generatedAt: Date;
    /** Whether some rows are withheld. */
    hasSuppressedValues: boolean;
    /** Whether it is out of date. */
    stale: boolean;
  } | null;
  /** Whether the filters leave no rows. */
  empty: boolean;
  /** Status messages. */
  keys: {
    /** Out-of-date note. */
    stale: TranslationKey;
    /** Unavailable message. */
    error: TranslationKey;
    /** Empty message. */
    empty: TranslationKey;
    /** Message when every row is withheld. */
    suppressedEmpty?: TranslationKey;
    /** Privacy note. */
    privacy: TranslationKey;
    /** Note when some rows are withheld. */
    suppressed: TranslationKey;
  };
  /**
   * Builds the tables.
   *
   * @returns Tables.
   */
  body: () => string;
}) {
  if (!snapshot) return blocks(`## ${title}`, t(keys.error)).trimEnd();
  return blocks(
    `## ${title}`,
    lastUpdated(snapshot.generatedAt),
    snapshot.stale && t(keys.stale),
    empty
      ? t(
          snapshot.hasSuppressedValues && keys.suppressedEmpty
            ? keys.suppressedEmpty
            : keys.empty,
        )
      : blocks(
          body(),
          t(keys.privacy),
          snapshot.hasSuppressedValues && t(keys.suppressed),
        ).trimEnd(),
  ).trimEnd();
}

/**
 * Formats the public trends page.
 *
 * @param match - Loaded route; `loaderData` is the page's Trends.
 * @returns Markdown.
 */
export function publicTrendsPage({ loaderData, search }: MarkdownMatch) {
  const data = loaderData as PublicTrendsData;
  const filters = parseCatalogTrendsSearch(
    (search ?? {}) as Record<string, unknown>,
  );
  const { productTypeId } = filters;
  const scoped = scopePublicTrends(
    { ...data, trends: data.catalogTrends },
    filters,
  );
  /**
   * Names a material row at the selected level.
   *
   * @param value - Material row.
   * @returns Linked label.
   */
  const material = (value: Parameters<typeof materialTrendHref>[0]) =>
    link(
      materialTrendLabel(value, filters.materialId, {
        general: t("web.trends.generalMaterial"),
        unspecified: t("web.trends.unspecifiedMaterial"),
      }),
      materialTrendHref(value),
    );
  const { penRefillTrends: pens } = data;
  /**
   * Formats refill formats as a table.
   *
   * @param values - Refill format rows.
   * @returns Table.
   */
  const penTable = (values: PublicPenRefillTrends["values"]) =>
    table(
      [
        t("web.trends.refillFormat"),
        t("web.pens.refill.compatiblePens"),
        t("web.trends.standaloneRefills"),
      ],
      values.map((value) => [
        text(value.label),
        value.compatiblePenCount,
        value.standaloneRefillCount,
      ]),
    );
  const materials = [
    ...data.catalogMaterialTrends,
    ...(data.collectionMaterialTrends?.itemValues ?? []),
  ];
  const makerProducts = [
    ...(data.makerProductTrends?.makerValues ?? []),
    ...(data.makerProductTrends?.productValues ?? []),
  ];
  const productType = [
    ...data.catalogTrends,
    ...(data.collectionTrends?.values ?? []),
    ...(data.partAccessoryTrends?.values ?? []),
  ].find((trend) => trend.productTypeId === productTypeId)?.productTypeName;
  return blocks(
    `# ${t("web.trends.title")}`,
    filterLine(filters, {
      maker: makerProducts.find((value) => value.makerId === filters.makerId)
        ?.makerName,
      material:
        materials.find((value) => value.materialId === filters.materialId)
          ?.materialName ?? undefined,
      materialSpecific:
        materials.find(
          (value) => value.materialSpecificId === filters.materialSpecificId,
        )?.materialSpecificName ?? undefined,
      product:
        makerProducts.find((value) => value.productId === filters.productId)
          ?.productName ?? undefined,
      productType: productType && typeLabel(productType),
    }),
    statusSection({
      /**
       * Selects a status, keeping the other filters.
       *
       * @param status - Status to select.
       * @returns Address.
       */
      href: (status) => trendsHref("/trends", filters, { status }),
      items: data.statusItems,
      selected: filters.status,
      totals: data.statusTrends,
    }),
    blocks(
      `## ${t("web.trends.activity")}`,
      `${t("web.trends.activityRange")}: ${t(rangeLabelKeys[filters.range ?? "year"])}`,
      timeSeries(
        data.activityTrends.values.map(({ bucketStart }) => bucketStart),
        [
          [
            t("web.trends.catalogRecordsAdded"),
            data.activityTrends.values.map(({ catalogCount }) => catalogCount),
          ],
          [
            t("web.trends.addedToPocketTrash"),
            data.activityTrends.values.map(
              ({ collectionCount }) => collectionCount,
            ),
          ],
        ],
        // Activity filters on event times, so no rows means nothing was added.
        "0",
      ),
      t("web.trends.activityPrivacy"),
    ).trimEnd(),
    data.lifecycleTrends &&
      blocks(
        `## ${t("web.trends.lifecycle" as TranslationKey)}`,
        lastUpdated(data.lifecycleTrends.generatedAt),
        timeSeries(
          data.lifecycleTrends.values.map(({ bucketStart }) => bucketStart),
          [
            [
              t("web.trends.acquisitions" as TranslationKey),
              data.lifecycleTrends.values.map(
                ({ acquisitionCount }) => acquisitionCount,
              ),
            ],
            [
              t("web.trends.departures" as TranslationKey),
              data.lifecycleTrends.values.map(
                ({ departureCount }) => departureCount,
              ),
            ],
          ],
          // The lifecycle reader drops a partly covered first period, so no rows is not proof of zero.
          "—",
        ),
        t("web.trends.lifecyclePrivacy" as TranslationKey),
        data.lifecycleTrends.stale &&
          t("web.trends.lifecycleStale" as TranslationKey),
      ).trimEnd(),
    blocks(
      `## ${t("web.trends.catalogProducts")}`,
      scoped.catalogTrends.length
        ? withChart(
            [t("web.trends.productType"), t("web.trends.catalogProducts")],
            scoped.catalogTrends.map((trend) => [
              link(
                typeLabel(trend.productTypeName),
                trendsHref("/trends", filters, {
                  makerId: undefined,
                  productId: undefined,
                  productTypeId: trend.productTypeId,
                }),
              ),
              trend.count,
            ]),
          )
        : t("web.trends.empty"),
    ).trimEnd(),
    data.spinnerTrends &&
      productTypeId === data.spinnerTrends.productTypeId &&
      detailSection(data.spinnerTrends, {
        description: "web.trends.spinnerDescription",
        metrics: spinnerMetricLabelKeys,
        privacy: "web.trends.spinnerPrivacy",
        suppressed: "web.trends.spinnerSuppressed",
        title: "web.trends.spinnerTitle",
      }),
    data.sliderTrends &&
      productTypeId === data.sliderTrends.productTypeId &&
      detailSection(data.sliderTrends, {
        description: "web.trends.sliderDescription",
        metrics: sliderMetricLabelKeys,
        privacy: "web.trends.sliderPrivacy",
        suppressed: "web.trends.sliderSuppressed",
        title: "web.trends.sliderTitle",
      }),
    pens &&
      pens.values.length > 0 &&
      (productTypeId === pens.penProductTypeId ||
        productTypeId === pens.refillProductTypeId) &&
      blocks(
        `## ${t("web.trends.penRefillTitle")}`,
        t("web.trends.penRefillDescription"),
        t("web.trends.coverage", {
          coverage: new Intl.NumberFormat(DEFAULT_LOCALE, {
            maximumFractionDigits: 1,
          }).format(pens.penCoveragePercent),
        }),
        // Past eight formats the page's chart groups the rest into Other.
        pens.values.length > 8 &&
          penTable(
            penRefillTrendChartValues(pens.values, t("web.trends.other")),
          ),
        pens.values.length > 8 && `#### ${t("web.trends.exactValues")}`,
        penTable(pens.values),
      ).trimEnd(),
    blocks(
      `## ${t("web.trends.catalogMaterials")}`,
      scoped.catalogMaterials.length
        ? withChart(
            [t("web.trends.material"), t("web.trends.catalogProducts")],
            scoped.catalogMaterials.map((value) => [
              material(value),
              value.count,
            ]),
          )
        : t("web.trends.materialsEmpty"),
    ).trimEnd(),
    snapshotSection({
      /**
       * Builds the section's tables.
       *
       * @returns Tables.
       */
      body: () =>
        blocks(
          withChart(
            [t("web.trends.material"), t("web.trends.approximateItems")],
            scoped.collectionMaterials.map((value) => [
              material(value),
              value.count,
            ]),
          ),
          `### ${t("web.trends.collectorMaterials")}`,
          withChart(
            [t("web.trends.material"), t("web.trends.approximateCollectors")],
            scoped.collectorMaterials.map((value) => [
              material(value),
              value.count,
            ]),
          ),
        ).trimEnd(),
      empty: scoped.collectionMaterials.length === 0,
      keys: {
        empty: "web.trends.materialsEmpty",
        error: "web.trends.materialsError",
        privacy: "web.trends.materialsPrivacy",
        stale: "web.trends.materialsStale",
        suppressed: "web.trends.materialsSuppressed",
        suppressedEmpty: "web.trends.materialsSuppressedEmpty",
      },
      snapshot: data.collectionMaterialTrends,
      title: t("web.trends.collectionMaterials"),
    }),
    snapshotSection({
      /**
       * Builds the section's tables.
       *
       * @returns Tables.
       */
      body: () =>
        blocks(
          scoped.makers.length
            ? withChart(
                [
                  t("web.trends.maker"),
                  t("web.trends.approximateCollectors"),
                  t("web.trends.approximateItems"),
                ],
                scoped.makers.map((value) => [
                  link(value.makerName, makerProductHref(value)),
                  value.collectorCount,
                  value.itemCount,
                ]),
              )
            : t("web.trends.makerProductsEmpty"),
          `### ${t("web.trends.products")}`,
          scoped.products.length
            ? withChart(
                [
                  t("web.trends.product"),
                  t("web.trends.approximateCollectors"),
                  t("web.trends.approximateItems"),
                ],
                scoped.products.map((value) => [
                  link(
                    `${value.makerName} — ${value.productName ?? ""}`,
                    makerProductHref(value),
                  ),
                  value.collectorCount,
                  value.itemCount,
                ]),
              )
            : t("web.trends.makerProductsEmpty"),
        ).trimEnd(),
      empty: false,
      keys: {
        empty: "web.trends.makerProductsEmpty",
        error: "web.trends.makerProductsError",
        privacy: "web.trends.makerProductsPrivacy",
        stale: "web.trends.makerProductsStale",
        suppressed: "web.trends.makerProductsSuppressed",
      },
      snapshot: data.makerProductTrends,
      title: t("web.trends.makers"),
    }),
    snapshotSection({
      /**
       * Builds the section's tables.
       *
       * @returns Tables.
       */
      body: () =>
        blocks(
          withChart(
            [t("web.trends.productType"), t("web.trends.approximateItems")],
            scoped.collectionTrends.map((trend) => [
              text(typeLabel(trend.productTypeName)),
              trend.count,
            ]),
          ),
          `### ${t("web.trends.collectors")}`,
          withChart(
            [
              t("web.trends.productType"),
              t("web.trends.approximateCollectors"),
            ],
            scoped.collectionTrends.map((trend) => [
              text(typeLabel(trend.productTypeName)),
              trend.collectorCount,
            ]),
          ),
        ).trimEnd(),
      empty: scoped.collectionTrends.length === 0,
      keys: {
        empty: "web.trends.collectionItemsEmpty",
        error: "web.trends.collectionItemsError",
        privacy: "web.trends.collectionItemsPrivacy",
        stale: "web.trends.collectionItemsStale",
        suppressed: "web.trends.collectionItemsSuppressed",
        suppressedEmpty: "web.trends.collectionItemsSuppressedEmpty",
      },
      snapshot: data.collectionTrends,
      title: t("web.trends.collectionItems"),
    }),
    snapshotSection({
      /**
       * Builds the section's tables.
       *
       * @returns Tables.
       */
      body: () =>
        withChart(
          [t("web.trends.productType"), t("web.trends.approximateItems")],
          scoped.partAccessoryTrends.map((trend) => [
            text(typeLabel(trend.productTypeName)),
            trend.count,
          ]),
        ),
      empty: scoped.partAccessoryTrends.length === 0,
      keys: {
        empty: "web.trends.partsAndAccessoriesEmpty",
        error: "web.trends.partsAndAccessoriesError",
        privacy: "web.trends.partsAndAccessoriesPrivacy",
        stale: "web.trends.partsAndAccessoriesStale",
        suppressed: "web.trends.partsAndAccessoriesSuppressed",
        suppressedEmpty: "web.trends.partsAndAccessoriesSuppressedEmpty",
      },
      snapshot: data.partAccessoryTrends,
      title: t("web.trends.partsAndAccessories"),
    }),
  );
}

/**
 * Formats a published personal trends page.
 *
 * @param match - Loaded route; `loaderData` is the published owner.
 * @returns Markdown.
 */
export function personalTrendsPage({ loaderData, search }: MarkdownMatch) {
  const owner = loaderData as PersonalTrendsData;
  const filters = parseCatalogTrendsSearch(
    (search ?? {}) as Record<string, unknown>,
  );
  const productTypeName = owner.items.find(
    (item) => item.productTypeId === filters.productTypeId,
  )?.productTypeName;
  const trends = summarizeUserTrends(
    owner.items,
    owner.collections.length,
    filters,
  );
  return blocks(
    `# ${text(owner.username ?? "")} · ${t("web.userTrends.title" as TranslationKey)}`,
    t("web.userTrends.description" as TranslationKey),
    [
      `- ${t("web.userTrends.collectionSize" as TranslationKey)}: ${trends.itemCount}`,
      `- ${t("web.userTrends.collectionCount" as TranslationKey)}: ${trends.collectionCount}`,
    ].join("\n"),
    filterLine(filters, {
      maker: owner.items.find((item) => item.makerId === filters.makerId)
        ?.makerName,
      material: owner.items
        .flatMap((item) => item.materials)
        .find((material) => material.id === filters.materialId)?.name,
      materialSpecific: owner.items
        .flatMap((item) => item.materials)
        .find(
          (material) => material.specific?.id === filters.materialSpecificId,
        )?.specific?.name,
      product: owner.items.find((item) => item.productId === filters.productId)
        ?.name,
      productType: productTypeName && typeLabel(productTypeName),
    }),
    statusSection({
      /**
       * Selects a status, keeping the other filters.
       *
       * @param status - Status to select.
       * @returns Address.
       */
      href: (status) =>
        trendsHref(
          `/users/${encodeURIComponent(owner.username ?? "")}/trends`,
          filters,
          { status },
        ),
      items: owner.statusItems,
      selected: filters.status,
    }),
    ...(
      [
        [
          "web.trends.collectionItemsChartLabel",
          "web.trends.productType",
          trends.productTypes.map((value) => ({
            ...value,
            label: typeLabel(value.label),
          })),
        ],
        [
          "web.trends.collectionMaterialsChartLabel",
          "web.trends.material",
          trends.materials,
        ],
        ["web.trends.makersChartLabel", "web.trends.maker", trends.makers],
        [
          "web.trends.productsChartLabel",
          "web.trends.product",
          trends.products,
        ],
      ] as const
    ).map(([title, column, values]) =>
      blocks(
        `## ${t(title)}`,
        values.length
          ? withChart(
              [t(column), t("web.userTrends.items" as TranslationKey)],
              values.map((value) => [
                link(value.label, value.productsHref),
                value.count,
              ]),
            )
          : t("web.userTrends.empty" as TranslationKey),
      ).trimEnd(),
    ),
  );
}
