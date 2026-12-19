import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { activityTrendRanges } from "@package/services";
import type { ApiEnv } from "./app.js";
import {
  commonResponses,
  ok,
  type ResolveUserRuntime,
  type UserServices,
  userMiddleware,
  validationHook,
} from "./user-routes.js";

/** Snapshot fields every generated public chart carries. */
const generation = {
  generatedAt: z.iso.datetime(),
  stale: z.boolean().openapi({
    description: "Whether the snapshot is older than the refresh interval.",
  }),
};

/** Small counts are hidden as `null` so no collector can be singled out. */
const suppressedCount = z.number().nullable();

/** A count for one product type. */
const ProductTypeCount = z.object({
  count: z.number(),
  productTypeId: z.number().int(),
  productTypeName: z.string(),
});

/** A material or material-specific count. */
const MaterialCount = z.object({
  count: z.number(),
  isSpecificBreakdown: z.boolean(),
  materialId: z.number().int().nullable(),
  materialName: z.string().nullable(),
  materialSlug: z.string().nullable(),
  materialSpecificId: z.number().int().nullable(),
  materialSpecificName: z.string().nullable(),
  materialSpecificSlug: z.string().nullable(),
  productTypeId: z.number().int().nullable(),
});

/** A maker or product count. */
const MakerProductCount = z.object({
  collectorCount: z.number(),
  itemCount: z.number(),
  makerId: z.number().int(),
  makerName: z.string(),
  makerSlug: z.string(),
  materialId: z.number().int().nullable(),
  materialSpecificId: z.number().int().nullable(),
  productId: z.number().int().nullable(),
  productName: z.string().nullable(),
  productSlug: z.string().nullable(),
  productTypeId: z.number().int().nullable(),
  productTypeSlug: z.string().nullable(),
});

/** Coverage-qualified characteristics of spinners or sliders. */
const CharacteristicTrends = z
  .object({
    catalogProductCount: z.number(),
    productTypeId: z.number().int(),
    trends: z.array(
      z.object({
        coveragePercent: z.number(),
        hasSuppressedCollectionValues: z.boolean(),
        metric: z.string(),
        unit: z.enum(["g", "mm"]).nullable(),
        values: z.array(
          z.object({
            catalogCount: z.number(),
            collectionCount: suppressedCount,
            key: z.string(),
            label: z.string(),
            numericValue: z.number().nullable(),
          }),
        ),
      }),
    ),
  })
  .nullable();

/** One live item status in a public collection. */
const StatusItem = z.object({
  collectionId: z.number().int(),
  collectionItemId: z.number().int(),
  current: z.boolean(),
  name: z.string(),
  ownerUserId: z.number().int().openapi({
    description: "The owner's public profile ID, as in web collection links.",
  }),
  productId: z.number().int(),
  statuses: z.array(z.string()),
});

/** A status count, rounded, with a banded contributor count. */
const StatusCount = {
  approximateItemCount: z.number(),
  contributorCountBand: z.number(),
  status: z.string(),
};

/** Public charts read with no parameters: schema and loader by chart name. */
const publicCharts = {
  "catalog-materials": {
    /** The chart response. */
    schema: z.array(MaterialCount),
    /**
     * Loads the chart.
     *
     * @param s - User services.
     * @returns The chart data.
     */
    load: (s: UserServices) => s.trends.getPublicCatalogMaterialTrends(),
  },
  "collection-items": {
    /** The chart response. */
    schema: z
      .object({
        ...generation,
        hasSuppressedValues: z.boolean(),
        values: z.array(
          ProductTypeCount.extend({ collectorCount: z.number() }),
        ),
      })
      .nullable(),
    /**
     * Loads the chart.
     *
     * @param s - User services.
     * @returns The chart data.
     */
    load: (s: UserServices) => s.trends.getPublicCollectionItemTrends(),
  },
  "collection-materials": {
    /** The chart response. */
    schema: z
      .object({
        ...generation,
        collectorValues: z.array(MaterialCount),
        hasSuppressedValues: z.boolean(),
        itemValues: z.array(MaterialCount),
      })
      .nullable(),
    /**
     * Loads the chart.
     *
     * @param s - User services.
     * @returns The chart data.
     */
    load: (s: UserServices) => s.trends.getPublicCollectionMaterialTrends(),
  },
  "maker-products": {
    /** The chart response. */
    schema: z
      .object({
        ...generation,
        hasSuppressedValues: z.boolean(),
        makerValues: z.array(MakerProductCount),
        productValues: z.array(MakerProductCount),
      })
      .nullable(),
    /**
     * Loads the chart.
     *
     * @param s - User services.
     * @returns The chart data.
     */
    load: (s: UserServices) => s.trends.getPublicCollectionMakerProductTrends(),
  },
  "parts-accessories": {
    /** The chart response. */
    schema: z
      .object({
        ...generation,
        hasSuppressedValues: z.boolean(),
        values: z.array(ProductTypeCount),
      })
      .nullable(),
    /**
     * Loads the chart.
     *
     * @param s - User services.
     * @returns The chart data.
     */
    load: (s: UserServices) => s.trends.getPublicPartAccessoryTrends(),
  },
  "pen-refills": {
    /** The chart response. */
    schema: z
      .object({
        penCoveragePercent: z.number(),
        penProductTypeId: z.number().int(),
        refillProductTypeId: z.number().int(),
        values: z.array(
          z.object({
            compatiblePenCount: z.number(),
            key: z.string(),
            label: z.string(),
            standaloneRefillCount: z.number(),
          }),
        ),
      })
      .nullable(),
    /**
     * Loads the chart.
     *
     * @param s - User services.
     * @returns The chart data.
     */
    load: (s: UserServices) => s.trends.getPublicPenRefillTrends(),
  },
  "product-types": {
    /** The chart response. */
    schema: z.array(ProductTypeCount),
    /**
     * Loads the chart.
     *
     * @param s - User services.
     * @returns The chart data.
     */
    load: (s: UserServices) => s.catalog.listPublicProductTypeTrends(),
  },
  sliders: {
    /** The chart response. */
    schema: CharacteristicTrends,
    /**
     * Loads the chart.
     *
     * @param s - User services.
     * @returns The chart data.
     */
    load: (s: UserServices) => s.trends.getPublicSliderTrends(),
  },
  spinners: {
    /** The chart response. */
    schema: CharacteristicTrends,
    /**
     * Loads the chart.
     *
     * @param s - User services.
     * @returns The chart data.
     */
    load: (s: UserServices) => s.trends.getPublicSpinnerTrends(),
  },
  "status-items": {
    /** The chart response. */
    schema: z.array(StatusItem),
    /**
     * Loads the chart.
     *
     * @param s - User services.
     * @returns The chart data.
     */
    load: (s: UserServices) => s.collections.listPublicStatusItems(),
  },
  statuses: {
    /** The chart response. */
    schema: z
      .object({
        ...generation,
        productValues: z.array(
          z.object({
            ...StatusCount,
            productId: z.string(),
            productName: z.string(),
            productSlug: z.string(),
            productTypeSlug: z.string(),
          }),
        ),
        values: z.array(z.object(StatusCount)),
      })
      .nullable(),
    /**
     * Loads the chart.
     *
     * @param s - User services.
     * @returns The chart data.
     */
    load: (s: UserServices) => s.trends.getPublicCollectionStatusTrends(),
  },
} as const;

/** Chart names served by `GET /trends/public/{chart}`. */
const publicChartNames = Object.keys(publicCharts) as [
  keyof typeof publicCharts,
  ...(keyof typeof publicCharts)[],
];

/**
 * Builds the fields of a chart with one point per time bucket.
 *
 * @param point - Fields of one point besides its bucket start.
 * @returns Granularity, range, and point fields.
 * @template T - Point field shape.
 */
const series = <T extends z.ZodRawShape>(point: T) => ({
  granularity: z.enum(["day", "week", "month"]),
  range: z.enum(activityTrendRanges),
  values: z.array(z.object({ bucketStart: z.iso.datetime(), ...point })),
});

/** Catalog and collection additions over time. */
const ActivitySchema = z
  .object(
    series({ catalogCount: z.number(), collectionCount: suppressedCount }),
  )
  .openapi("PublicActivityTrends");

/** Collection acquisitions and departures over time. */
const LifecycleSchema = z
  .object({
    ...series({
      acquisitionCount: suppressedCount,
      departureCount: suppressedCount,
    }),
    ...generation,
    hasSuppressedValues: z.boolean(),
  })
  .nullable()
  .openapi("PublicLifecycleTrends");

/** The signed-in user's own charts, by name. */
const userCharts = {
  activity: z.object(series({ count: z.number() })),
  "collection-history": z.object({
    ...series({
      acquisitionCount: z.number(),
      collectionCount: z.number(),
      departureCount: z.number(),
    }),
    exactDateCount: z.number(),
    imputedDateCount: z.number(),
  }),
};

/** A required time range. */
const range = z
  .enum(activityTrendRanges)
  .openapi({ param: { in: "query", name: "range" } });

/**
 * Builds an optional positive ID query filter.
 *
 * @param name - Query parameter name.
 * @returns The filter schema.
 */
const idFilter = (name: string) =>
  z.coerce
    .number()
    .int()
    .positive()
    .optional()
    .openapi({ param: { in: "query", name } });

/**
 * Normalizes a service result to JSON, then keeps only the fields the schema declares.
 *
 * @param schema - Response schema; its objects drop undeclared fields.
 * @param value - Service result, possibly with dates and extra fields.
 * @returns The JSON response body.
 * @template T - Response schema type.
 */
function publicFields<T extends z.ZodType>(
  schema: T,
  value: unknown,
): z.infer<T> {
  return schema.parse(JSON.parse(JSON.stringify(value ?? null)));
}

/**
 * Registers the trends routes.
 *
 * @param api - API router mounted at the API prefix.
 * @param resolveRuntime - Resolves the user runtime for a request.
 */
export function registerTrendsRoutes(
  api: OpenAPIHono<ApiEnv>,
  resolveRuntime: ResolveUserRuntime,
) {
  const read = userMiddleware(resolveRuntime, "USER_READ_LIMITER");
  const security = [{ ClerkBearer: [] }];
  const tags = ["Trends"];

  api.openapi(
    createRoute({
      method: "get",
      path: "/trends/public/activity",
      operationId: "getPublicActivityTrends",
      summary: "Read catalog and collection additions over time",
      tags,
      security,
      middleware: [read],
      request: { query: z.object({ range }) },
      responses: {
        ...ok(ActivitySchema, "Additions per bucket."),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const data = await services.trends.getPublicActivityTrends(
        context.req.valid("query").range,
      );
      return context.json(publicFields(ActivitySchema, data), 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/trends/public/lifecycle",
      operationId: "getPublicLifecycleTrends",
      summary: "Read collection acquisitions and departures over time",
      description:
        "Filter by maker, material, or product type. `null` before the first snapshot.",
      tags,
      security,
      middleware: [read],
      request: {
        query: z.object({
          makerId: idFilter("makerId"),
          materialId: idFilter("materialId"),
          productTypeId: idFilter("productTypeId"),
          range,
        }),
      },
      responses: {
        ...ok(LifecycleSchema, "Acquisitions and departures per bucket."),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const { range: chosen, ...filters } = context.req.valid("query");
      const data = await services.trends.getPublicCollectionLifecycleTrends(
        chosen,
        filters,
      );
      return context.json(publicFields(LifecycleSchema, data), 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/trends/public/{chart}",
      operationId: "getPublicTrends",
      summary: "Read one public trends chart",
      description:
        "`catalog-materials`, `product-types`, and `pen-refills` count catalog products exactly. Collection charts round counts to 5 and leave out small categories, flagged by `hasSuppressedValues`; `spinners` and `sliders` show small collection counts as `null`. `status-items` lists public items. Snapshot charts return `null` before the first snapshot.",
      tags,
      security,
      middleware: [read],
      request: {
        params: z.object({
          chart: z
            .enum(publicChartNames)
            .openapi({ param: { in: "path", name: "chart" } }),
        }),
      },
      responses: {
        ...ok(
          z.union(publicChartNames.map((name) => publicCharts[name].schema)),
          "The chart; its shape depends on `chart`.",
        ),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const chart = publicCharts[context.req.valid("param").chart];
      return context.json(
        publicFields(chart.schema, await chart.load(services)),
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/trends/me/{chart}",
      operationId: "getMyTrends",
      summary: "Read one of your own trends charts",
      tags,
      security,
      middleware: [read],
      request: {
        params: z.object({
          chart: z
            .enum(["activity", "collection-history"])
            .openapi({ param: { in: "path", name: "chart" } }),
        }),
        query: z.object({ range }),
      },
      responses: {
        ...ok(
          z.union([userCharts.activity, userCharts["collection-history"]]),
          "Your items added per bucket, or your collection size, acquisitions, and departures per bucket.",
        ),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const { chart } = context.req.valid("param");
      const clerkId = context.get("userActor").clerkId;
      const chosen = context.req.valid("query").range;
      const data =
        chart === "activity"
          ? await services.trends.getUserActivityTrends(clerkId, chosen)
          : await services.trends.getUserCollectionHistoryTrends(
              clerkId,
              chosen,
            );
      return context.json(publicFields(userCharts[chart], data), 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/trends/users/{username}",
      operationId: "getPublishedUserTrends",
      summary: "Read a user's published status items",
      description:
        "Live item statuses in the user's public collections. Empty when the user is unknown, the profile is private, or the user has not published trends.",
      tags,
      security,
      middleware: [read],
      request: {
        params: z.object({
          username: z
            .string()
            .trim()
            .min(1)
            .max(256)
            .openapi({ param: { in: "path", name: "username" } }),
        }),
      },
      responses: {
        ...ok(
          z.object({ items: z.array(StatusItem) }).openapi("UserTrends"),
          "The user's public status items.",
        ),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const items = await services.collections.listPublicStatusItems(
        context.req.valid("param").username,
      );
      return context.json(
        { items: publicFields(z.array(StatusItem), items) },
        200,
      );
    },
    validationHook,
  );
}
