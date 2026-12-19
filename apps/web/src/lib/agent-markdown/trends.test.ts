import type {
  PublicCollectionMakerProductTrends,
  PublicMaterialTrend,
  PublicUserCollectionItem,
} from "@package/services";
import { describe, expect, it, vi } from "vitest";
import { markdownResponse } from "./response";

/** Logger stub. */
const logger = { error: vi.fn() };

/** When every generation was made. */
const generatedAt = new Date("2026-10-14T12:00:00.000Z");

/** Catalog material rows: one general, one specific. */
const catalogMaterialTrends: PublicMaterialTrend[] = [
  {
    count: 14,
    isSpecificBreakdown: false,
    materialId: 3000,
    materialName: "Titanium",
    materialSlug: "titanium",
    materialSpecificId: null,
    materialSpecificName: null,
    materialSpecificSlug: null,
    productTypeId: null,
  },
  {
    count: 9,
    isSpecificBreakdown: true,
    materialId: 3000,
    materialName: "Titanium",
    materialSlug: "titanium",
    materialSpecificId: 3001,
    materialSpecificName: "6Al-4V",
    materialSpecificSlug: "6al-4v",
    productTypeId: null,
  },
];

/** Maker and product rows in the unfiltered scope. */
const makerProductTrends: PublicCollectionMakerProductTrends = {
  generatedAt,
  hasSuppressedValues: true,
  makerValues: [
    {
      collectorCount: 20,
      itemCount: 30,
      makerId: 4000,
      makerName: "Machine Era",
      makerSlug: "machine-era",
      materialId: null,
      materialSpecificId: null,
      productId: null,
      productName: null,
      productSlug: null,
      productTypeId: null,
      productTypeSlug: null,
    },
  ],
  productValues: [
    {
      collectorCount: 15,
      itemCount: 20,
      makerId: 4000,
      makerName: "Machine Era",
      makerSlug: "machine-era",
      materialId: null,
      materialSpecificId: null,
      productId: 5000,
      productName: "Original",
      productSlug: "original",
      productTypeId: null,
      productTypeSlug: "pen",
    },
  ],
  stale: false,
};

/**
 * Builds public Trends loader data.
 *
 * @param overrides - Fields to replace.
 * @returns Loader data for `/trends`.
 */
function trendsData(overrides: object = {}) {
  return {
    activityTrends: {
      granularity: "month",
      range: "year",
      values: [
        {
          bucketStart: new Date("2026-08-01T00:00:00.000Z"),
          catalogCount: 8,
          collectionCount: 15,
        },
        {
          bucketStart: new Date("2026-09-01T00:00:00.000Z"),
          catalogCount: 12,
          collectionCount: null,
        },
      ],
    },
    catalogMaterialTrends,
    catalogTrends: [
      { count: 18, productTypeId: 1000, productTypeName: "Spinner" },
      { count: 7, productTypeId: 1002, productTypeName: "Pen" },
    ],
    collectionMaterialTrends: {
      collectorValues: catalogMaterialTrends.map((value) => ({
        ...value,
        count: 5,
      })),
      generatedAt,
      hasSuppressedValues: true,
      itemValues: catalogMaterialTrends.map((value) => ({
        ...value,
        count: 15,
      })),
      stale: false,
    },
    collectionTrends: {
      generatedAt,
      hasSuppressedValues: false,
      stale: true,
      values: [
        {
          collectorCount: 10,
          count: 90,
          productTypeId: 1000,
          productTypeName: "Spinner",
        },
      ],
    },
    lifecycleTrends: {
      generatedAt,
      granularity: "month",
      hasSuppressedValues: true,
      range: "year",
      stale: false,
      values: [
        {
          acquisitionCount: null,
          bucketStart: new Date("2026-09-01T00:00:00.000Z"),
          departureCount: 10,
        },
      ],
    },
    makerProductTrends,
    partAccessoryTrends: {
      generatedAt,
      hasSuppressedValues: true,
      stale: false,
      values: [],
    },
    penRefillTrends: null,
    sliderTrends: null,
    spinnerTrends: {
      catalogProductCount: 18,
      productTypeId: 1000,
      trends: [
        {
          coveragePercent: 72.2,
          hasSuppressedCollectionValues: true,
          metric: "weight",
          unit: "g",
          values: [
            {
              catalogCount: 4,
              collectionCount: null,
              key: "55",
              label: "55",
              numericValue: 55.5,
            },
          ],
        },
      ],
    },
    statusItems: [
      {
        collectionId: 2,
        collectionItemId: 3,
        current: true,
        name: "Public grail",
        ownerUserId: 1,
        productId: 5000,
        statuses: ["grail"],
      },
    ],
    statusTrends: {
      generatedAt,
      productValues: [],
      stale: false,
      values: [
        { approximateItemCount: 25, contributorCountBand: 5, status: "grail" },
      ],
    },
    ...overrides,
  };
}

/**
 * Formats a page through the Markdown handler.
 *
 * @param routeId - Route ID.
 * @param loaderData - Loader result.
 * @param search - URL search values.
 * @returns Markdown body.
 * @rejects When the body cannot be read.
 */
async function render(
  routeId: string,
  loaderData: unknown,
  search: Record<string, unknown> = {},
) {
  const response = markdownResponse({
    logger,
    matches: [
      { params: {}, routeId: "__root__", search, status: "success" },
      { loaderData, params: {}, routeId, search, status: "success" },
    ],
    method: "GET",
    status: 200,
  });
  expect(response?.status).toBe(200);
  return (await response?.text()) ?? "";
}

describe("public trends Markdown", () => {
  it("gives every chart a heading and a table", async () => {
    const body = await render("/trends", trendsData());
    expect(body).toMatch(/^# Trends\n/u);
    for (const heading of [
      "## Collection item statuses",
      "## Records added",
      "## Catalog products",
      "## Catalog products by material",
      "## Currently owned items by material",
      "## Most collected makers",
      "## Collection items",
      "## Parts and Accessories",
    ]) {
      expect(body).toContain(heading);
    }
    expect(body).toContain("| Product type | Catalog products |");
    expect(body).toContain("| Spinner | 18 |");
    expect(body).toContain("| Pen | 7 |");
    expect(body).toContain("| [Titanium](/materials/titanium) | 14 |");
    expect(body).toContain(
      "| [Machine Era](/products?maker=4000&view=all) | 20 | 30 |",
    );
    expect(body).toContain("| Grail | ≈ 25 | 1 |");
    expect(body).toContain("Last updated Oct 14, 2026");
    expect(body).toContain("Collection-item Trends may be out of date.");
  });

  it("applies the filters and time range in the address", async () => {
    const body = await render("/trends", trendsData(), {
      productTypeId: "1000",
      range: "30-days",
    });
    expect(body).toContain("Time range: 30 days");
    expect(body).toContain("| Spinner | 18 |");
    expect(body).not.toContain("| Pen | 7 |");
    expect(body).toContain("## Spinner details");
    const material = await render("/trends", trendsData(), {
      materialId: "3000",
    });
    expect(material).toContain("| [6Al-4V](/materials/titanium/6al-4v) | 9 |");
    expect(material).not.toContain("| [Titanium](/materials/titanium) | 14 |");
    expect(material).not.toContain("## Spinner details");
  });

  it("lists the items of the status in the address", async () => {
    const body = await render("/trends", trendsData(), { status: "grail" });
    expect(body).toContain("- [Public grail](/collections/1/2/3)");
  });

  it("shows withheld values as hidden, never zero, with the privacy notes", async () => {
    const body = await render("/trends", trendsData(), {
      productTypeId: "1000",
    });
    expect(body).toContain("| Sep 1, 2026 | 12 | Hidden |");
    expect(body).toContain("| Sep 1, 2026 | Hidden | 10 |");
    expect(body).toContain("| 55.5 g | 4 | Hidden |");
    expect(body).toContain("Missing points are privacy-protected gaps.");
    expect(body).toContain("rounded to the nearest five");
    expect(body).toContain(
      "Some collection values are hidden because they do not meet the privacy threshold.",
    );
  });

  it("explains empty and unavailable data instead of printing empty tables", async () => {
    const body = await render(
      "/trends",
      trendsData({
        catalogTrends: [],
        collectionTrends: null,
        lifecycleTrends: { ...trendsData().lifecycleTrends, values: [] },
        statusItems: [],
        statusTrends: null,
      }),
    );
    expect(body).toContain(
      "No catalog products are available for these filters.",
    );
    expect(body).toContain("Collection-item Trends are unavailable right now.");
    expect(body).toContain(
      "Parts and Accessories Trends are hidden until the privacy threshold is met.",
    );
    expect(body).toContain("No collection items match these filters.");
    expect(body).toContain("No collection items match this status.");
    expect(body).not.toContain("| Product type | Catalog products |");
  });
});

/**
 * Builds a public collection item.
 *
 * @param overrides - Fields to replace.
 * @returns Item.
 */
function item(overrides: object = {}) {
  return {
    makerId: 10,
    makerName: "Maker",
    materials: [{ id: 30, name: "Titanium", slug: "titanium", specific: null }],
    name: "Product",
    productId: 100,
    productSlug: "product",
    productTypeId: 1,
    productTypeName: "Slider",
    productTypeSlug: "slider",
    ...overrides,
  } as unknown as PublicUserCollectionItem;
}

/** A published owner, as the loader returns it. */
const owner = {
  collections: [{ id: 1 }, { id: 2 }],
  items: [
    item(),
    item({
      makerId: 11,
      makerName: "Other maker",
      name: "Plate",
      productId: 200,
      productSlug: "plate",
    }),
  ],
  statusItems: [],
  username: "collector",
};

describe("personal trends Markdown", () => {
  it("formats a published profile's trends", async () => {
    const body = await render("/users/$username/trends", owner);
    expect(body).toMatch(/^# collector · /u);
    expect(body).toContain("| Product type | Items |");
    expect(body).toContain("| [Slider](/products?type=slider&view=all) | 2 |");
    expect(body).toContain("| [Product](/products/slider/product) | 1 |");
  });

  it("applies the filters in the address", async () => {
    const body = await render("/users/$username/trends", owner, {
      makerId: "11",
    });
    expect(body).toContain("| [Plate](/products/slider/plate) | 1 |");
    expect(body).not.toContain("| [Product](/products/slider/product) |");
  });

  it("explains filters that match nothing", async () => {
    const body = await render("/users/$username/trends", owner, {
      makerId: "99",
    });
    expect(body).toContain("No collection items match these filters.");
    expect(body).not.toContain("| Product type | Items |");
  });

  it("answers an unpublished profile with the same 404 as a missing page", async () => {
    /**
     * Formats a not-found match.
     *
     * @param routeId - Route that was not found.
     * @returns Markdown body.
     * @rejects When the body cannot be read.
     */
    const notFound = async (routeId: string) => {
      const response = markdownResponse({
        logger,
        matches: [
          { params: {}, routeId: "__root__", status: "success" },
          { params: {}, routeId, status: "notFound" },
        ],
        method: "GET",
        status: 404,
      });
      expect(response?.status).toBe(404);
      return response?.text();
    };
    expect(await notFound("/users/$username/trends")).toBe(
      await notFound("/help/$slug"),
    );
  });
});
