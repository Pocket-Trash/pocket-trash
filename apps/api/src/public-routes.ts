import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  type CatalogImage,
  type CatalogProduct,
  type MakerLogo,
  type PublicCollectionOwner,
  signImages,
  type UserCollectionItem,
} from "@package/services";
import { makerLinkKinds } from "@package/services/maker-links";
import { SEARCH_QUERY_MAX_LENGTH } from "@package/services/search-limits";
import type { ApiEnv } from "./app.js";
import {
  CollectionItemSchema,
  CollectionSchema,
  commonResponses,
  ImageSchema,
  idParam,
  notFoundResponse,
  ok,
  ProductSchema,
  type ResolveUserRuntime,
  toCollection,
  toCollectionItem,
  toImages,
  toProduct,
  type UserServices,
  userMiddleware,
  validationHook,
} from "./user-routes.js";

/** Another user's public item, with its owner's public identity. */
const PublicItemSchema = CollectionItemSchema.extend({
  owner: z.object({
    userId: z.number().int().openapi({
      description: "Public profile ID, as in web collection links.",
    }),
    username: z
      .string()
      .nullable()
      .openapi({ description: "`null` while the profile is private." }),
  }),
}).openapi("PublicCollectionItem");

/** A collector and their visible collections. */
const CollectorSchema = z
  .object({
    collections: z.array(CollectionSchema),
    imageUrl: z.string().nullable(),
    isProfilePublic: z.boolean(),
    itemCount: z.number().int(),
    publishTrends: z.boolean(),
    userId: z.number().int(),
    username: z.string().nullable(),
  })
  .openapi("Collector");

/** A maker's public address and approximate coordinates. */
const MakerLocationSchema = z
  .object({
    city: z.string().nullable(),
    countryCode: z
      .string()
      .openapi({ description: "ISO 3166-1 alpha-2 country code." }),
    latitude: z.number(),
    longitude: z.number(),
    postalCode: z.string().nullable(),
    region: z.string().nullable(),
    street: z.string().nullable(),
  })
  .openapi("MakerLocation", {
    description:
      "Address the maker publishes. Coordinates are rounded to 2 decimals (about 1 km). Coordinates © OpenStreetMap contributors, ODbL.",
  });

/** A maker logo for one theme. */
const MakerLogoSchema = z
  .object({
    height: z.number().int().openapi({ description: "Pixel height." }),
    url: z.string().openapi({ description: "Image URL." }),
    width: z.number().int().openapi({ description: "Pixel width." }),
  })
  .openapi("MakerLogo");

/**
 * Signs a maker's logos and keeps only their public fields.
 *
 * @param logo - The maker's logo for each theme.
 * @param services - User services that may sign URLs.
 * @returns Each theme's logo URL and size, or `null`.
 * @rejects When signing fails.
 */
async function toLogos(
  logo: Record<"dark" | "light", MakerLogo | null>,
  services: UserServices,
) {
  const [dark, light] = await Promise.all(
    [logo.dark, logo.light].map(async (image) => {
      if (!image) return null;
      const [signed] = services.signImageUrl
        ? await signImages([image], services.signImageUrl)
        : [image];
      return signed
        ? { height: signed.height, url: signed.url, width: signed.width }
        : null;
    }),
  );
  return { dark: dark ?? null, light: light ?? null };
}

/** One of a maker's websites or social links. */
const MakerLinkSchema = z
  .object({
    kind: z.enum(makerLinkKinds),
    label: z
      .string()
      .nullable()
      .openapi({ description: "Name to show as the link text, if any." }),
    url: z.string().openapi({ description: "Full https address." }),
  })
  .openapi("MakerLink");

/** A maker's phone number in two forms. */
const MakerPhoneSchema = z
  .object({
    display: z.string().openapi({
      description: "International format, such as +1 604 555 0142.",
    }),
    e164: z.string().openapi({
      description: "E.164 form for tel: links, such as +16045550142.",
    }),
  })
  .openapi("MakerPhone");

/** A maker with gallery images. */
const MakerSchema = z.object({
  description: z.string().nullable(),
  id: z.number().int(),
  images: z.array(ImageSchema),
  location: MakerLocationSchema.nullable(),
  name: z.string(),
  rootUrl: z.string().nullable(),
  slug: z.string(),
});

/** A located maker as the maker map shows it. */
const MakerPinSchema = z
  .object({
    city: z.string().nullable(),
    countryCode: z
      .string()
      .openapi({ description: "ISO 3166-1 alpha-2 country code." }),
    id: z.number().int(),
    latitude: z
      .number()
      .openapi({ description: "Rounded to 2 decimals, about 1 km." }),
    longitude: z.number().openapi({ description: "Rounded to 2 decimals." }),
    name: z.string(),
    productTypes: z.array(z.string()).openapi({
      description:
        "Top-level product type slugs of the maker's public products, by type name.",
    }),
    region: z.string().nullable(),
    slug: z.string(),
  })
  .openapi("MakerPin");

/** Catalog and collection counts for a maker or material. */
const counts = {
  collectionItemCount: z.number().int(),
  productCount: z.number().int(),
};

/** A material or material specific in a list. */
const MaterialSummarySchema = z.object({
  ...counts,
  id: z.number().int(),
  leadImage: ImageSchema.nullable(),
  name: z.string(),
  slug: z.string(),
});

/** A material specific's own fields. */
const specificFields = {
  description: z.string().nullable(),
  materialId: z.number().int(),
};

/** One search hit. */
const SearchResultSchema = z.object({
  context: z.string().optional(),
  highlights: z.array(z.object({ matched: z.boolean(), text: z.string() })),
  href: z.string().openapi({ description: "Web app path of the record." }),
  id: z.number().int(),
  imageUrl: z.string().optional(),
  kind: z.string(),
  ownerIsProfilePublic: z.boolean().optional(),
  parentId: z.number().int().optional(),
  title: z.string(),
});

/** Search groups the search page offers. */
const searchGroups = [
  "all",
  "products",
  "collections",
  "makers",
  "people",
  "materials",
  "resources",
] as const;

/**
 * Serializes another user's item with its owner's public identity.
 *
 * @param item - Item as the service returns it for this viewer.
 * @param services - User services that may sign URLs.
 * @returns The public item without account IDs.
 */
async function toPublicItem(item: UserCollectionItem, services: UserServices) {
  return {
    ...(await toCollectionItem(item, services)),
    // Some services return the raw username, so hide it here as the web does.
    owner: {
      userId: item.ownerUserId,
      username: item.ownerIsProfilePublic ? (item.ownerUsername ?? null) : null,
    },
  };
}

/**
 * Serializes a list of other users' items.
 *
 * @param items - Items as the service returns them.
 * @param services - User services that may sign URLs.
 * @returns Public items.
 */
async function toPublicItems(
  items: UserCollectionItem[],
  services: UserServices,
) {
  return await Promise.all(items.map((item) => toPublicItem(item, services)));
}

/**
 * Serializes products.
 *
 * @param products - Products as the service returns them.
 * @param services - User services that may sign URLs.
 * @returns Products.
 */
async function toProducts(products: CatalogProduct[], services: UserServices) {
  return await Promise.all(
    products.map((product) => toProduct(product, services)),
  );
}

/**
 * Serializes one optional image.
 *
 * @param image - Image, or `null`.
 * @param services - User services that may sign URLs.
 * @returns The image, or `null` when absent or deleted.
 */
async function toImage(image: CatalogImage | null, services: UserServices) {
  return image ? ((await toImages([image], services))[0] ?? null) : null;
}

/**
 * Serializes a collector without their items.
 *
 * @param owner - Collector as the service returns it.
 * @param services - User services that may sign URLs.
 * @returns The collector's public fields.
 */
async function toCollector(
  owner: PublicCollectionOwner,
  services: UserServices,
): Promise<z.infer<typeof CollectorSchema>> {
  return {
    collections: await Promise.all(
      owner.collections.map((collection) => toCollection(collection, services)),
    ),
    imageUrl: owner.imageUrl,
    isProfilePublic: owner.isProfilePublic,
    itemCount: owner.itemCount,
    publishTrends: owner.publishTrends,
    userId: owner.userId,
    username: owner.username,
  };
}

/**
 * Registers the routes for browsing other users' public collections, makers, materials, and search.
 *
 * @param api - API router mounted at the API prefix.
 * @param resolveRuntime - Resolves the user runtime for a request.
 */
export function registerPublicRoutes(
  api: OpenAPIHono<ApiEnv>,
  resolveRuntime: ResolveUserRuntime,
) {
  const read = userMiddleware(resolveRuntime, "USER_READ_LIMITER");
  const security = [{ ClerkBearer: [] }];
  /**
   * Builds a slug path parameter.
   *
   * @param name - Parameter name.
   * @returns The parameter schema.
   */
  const slugParam = (name: string) =>
    z
      .string()
      .min(1)
      .openapi({ param: { in: "path", name } });
  const collectorPath = z.object({ userId: idParam("userId") });
  const collectionPath = collectorPath.extend({
    collectionId: idParam("collectionId"),
  });

  api.openapi(
    createRoute({
      method: "get",
      path: "/collectors",
      operationId: "listCollectors",
      summary: "List collectors",
      description:
        "Users with collections you can see, and those collections. Read a collector for their items.",
      tags: ["Public"],
      security,
      middleware: [read],
      responses: {
        ...ok(z.array(CollectorSchema), "Collectors."),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const owners = await services.collections.listOwners(
        context.get("userActor"),
      );
      return context.json(
        await Promise.all(owners.map((owner) => toCollector(owner, services))),
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/collectors/{userId}",
      operationId: "getCollector",
      summary: "Read a collector",
      description: "Their collections and items you can see.",
      tags: ["Public"],
      security,
      middleware: [read],
      request: { params: collectorPath },
      responses: {
        ...ok(
          CollectorSchema.extend({ items: z.array(PublicItemSchema) }).openapi(
            "CollectorDetail",
          ),
          "The collector.",
        ),
        ...notFoundResponse,
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const { userId } = context.req.valid("param");
      const [owner] = await services.collections.listOwners(
        context.get("userActor"),
        userId,
      );
      if (!owner) return context.json({ error: "not_found" }, 404);
      return context.json(
        {
          ...(await toCollector(owner, services)),
          items: await toPublicItems(owner.items, services),
        },
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/collectors/{userId}/collections/{collectionId}",
      operationId: "getPublicCollection",
      summary: "Read another user's collection",
      tags: ["Public"],
      security,
      middleware: [read],
      request: { params: collectionPath },
      responses: {
        ...ok(
          z
            .object({
              collection: CollectionSchema,
              items: z.array(PublicItemSchema),
            })
            .openapi("PublicCollection"),
          "The collection and its items you can see.",
        ),
        ...notFoundResponse,
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const { collectionId, userId } = context.req.valid("param");
      const input = {
        collectionId,
        ownerUserId: userId,
        viewer: context.get("userActor"),
      };
      const collection = await services.collections.getPublicCollection(input);
      if (!collection) return context.json({ error: "not_found" }, 404);
      const items = await services.collections.listCollectionItems(input);
      return context.json(
        {
          collection: await toCollection(collection, services),
          items: await toPublicItems(items, services),
        },
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/collectors/{userId}/collections/{collectionId}/items/{collectionItemId}",
      operationId: "getPublicCollectionItem",
      summary: "Read another user's item",
      description:
        "Installed parts appear as item IDs; read each one through this route.",
      tags: ["Public"],
      security,
      middleware: [read],
      request: {
        params: collectionPath.extend({
          collectionItemId: idParam("collectionItemId"),
        }),
      },
      responses: {
        ...ok(PublicItemSchema, "The item."),
        ...notFoundResponse,
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const { collectionId, collectionItemId, userId } =
        context.req.valid("param");
      const item = await services.collections.getPublicItem({
        collectionId,
        collectionItemId,
        ownerUserId: userId,
        viewer: context.get("userActor"),
      });
      if (!item) return context.json({ error: "not_found" }, 404);
      return context.json(await toPublicItem(item, services), 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/users/{username}",
      operationId: "getPublicUserProfile",
      summary: "Find a public profile by username",
      description:
        "Returns the profile's `userId` for the collector routes. Private profiles return `404`.",
      tags: ["Public"],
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
          z
            .object({ userId: z.number().int(), username: z.string() })
            .openapi("PublicProfile"),
          "The profile.",
        ),
        ...notFoundResponse,
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const user = await services.users.getPublicByUsername(
        context.req.valid("param").username,
      );
      if (!user?.username) return context.json({ error: "not_found" }, 404);
      return context.json({ userId: user.id, username: user.username }, 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/makers",
      operationId: "listPublicMakers",
      summary: "List makers",
      tags: ["Public"],
      security,
      middleware: [read],
      responses: {
        ...ok(
          z.array(MakerSchema.extend(counts)).openapi("MakerSummary"),
          "Makers with their product and collection counts.",
        ),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const makers = await services.catalog.listPublicMakers();
      return context.json(
        await Promise.all(
          makers.map(async (maker) => ({
            collectionItemCount: maker.collectionItemCount,
            description: maker.description,
            id: maker.id,
            images: await toImages(maker.images, services),
            location: maker.location,
            name: maker.name,
            productCount: maker.productCount,
            rootUrl: maker.rootUrl,
            slug: maker.slug,
          })),
        ),
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      // Before /makers/{makerSlug}; no maker can take the slug "map".
      path: "/makers/map",
      operationId: "listPublicMakerPins",
      summary: "List makers for the map",
      tags: ["Public"],
      security,
      middleware: [read],
      responses: {
        ...ok(
          z.array(MakerPinSchema),
          "Located makers with their top-level product types.",
        ),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      return context.json(await services.catalog.listPublicMakerPins(), 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/makers/{makerSlug}",
      operationId: "getPublicMaker",
      summary: "Read a maker",
      tags: ["Public"],
      security,
      middleware: [read],
      request: { params: z.object({ makerSlug: slugParam("makerSlug") }) },
      responses: {
        ...ok(
          MakerSchema.extend({
            collectionItems: z.array(PublicItemSchema),
            links: z.array(MakerLinkSchema).openapi({
              description: "Websites and social links in display order.",
            }),
            logo: z
              .object({
                dark: MakerLogoSchema.nullable(),
                light: MakerLogoSchema.nullable(),
              })
              .openapi({
                description:
                  "The logo for each theme; with one, show it in both.",
              }),
            phone: MakerPhoneSchema.nullable(),
            products: z.array(ProductSchema),
          }).openapi("MakerDetail"),
          "The maker, its products, and public items.",
        ),
        ...notFoundResponse,
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const maker = await services.catalog.getPublicMakerDetail(
        context.req.valid("param").makerSlug,
      );
      if (!maker) return context.json({ error: "not_found" }, 404);
      return context.json(
        {
          collectionItems: await toPublicItems(maker.collectionItems, services),
          description: maker.description,
          id: maker.id,
          images: await toImages(maker.images, services),
          links: maker.links,
          location: maker.location,
          logo: await toLogos(maker.logo, services),
          name: maker.name,
          phone: maker.phone,
          products: await toProducts(maker.products, services),
          rootUrl: maker.rootUrl,
          slug: maker.slug,
        },
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/materials",
      operationId: "listPublicMaterials",
      summary: "List materials",
      tags: ["Public"],
      security,
      middleware: [read],
      responses: {
        ...ok(
          z.array(MaterialSummarySchema).openapi("MaterialSummary"),
          "Materials with their product and collection counts.",
        ),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const materials = await services.catalog.listPublicMaterials();
      return context.json(
        await Promise.all(
          materials.map(async (material) => ({
            collectionItemCount: material.collectionItemCount,
            id: material.id,
            leadImage: await toImage(material.leadImage, services),
            name: material.name,
            productCount: material.productCount,
            slug: material.slug,
          })),
        ),
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/materials/{materialSlug}",
      operationId: "getPublicMaterial",
      summary: "Read a material",
      description:
        "Pass `specific` to read one material specific, such as a grade or alloy.",
      tags: ["Public"],
      security,
      middleware: [read],
      request: {
        params: z.object({ materialSlug: slugParam("materialSlug") }),
        query: z.object({
          specific: z
            .string()
            .min(1)
            .max(128)
            .optional()
            .openapi({ param: { in: "query", name: "specific" } }),
        }),
      },
      responses: {
        ...ok(
          MaterialSummarySchema.extend({
            collectionItems: z.array(PublicItemSchema),
            description: z.string().nullable(),
            images: z.array(ImageSchema),
            products: z.array(ProductSchema),
            specific: z
              .object({
                ...specificFields,
                id: z.number().int(),
                name: z.string(),
                slug: z.string(),
              })
              .nullable(),
            specifics: z.array(MaterialSummarySchema.extend(specificFields)),
          }).openapi("MaterialDetail"),
          "The material, its products, and public items.",
        ),
        ...notFoundResponse,
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const material = await services.catalog.getPublicMaterial(
        context.req.valid("param").materialSlug,
        context.req.valid("query").specific,
      );
      if (!material) return context.json({ error: "not_found" }, 404);
      return context.json(
        {
          collectionItemCount: material.collectionItemCount,
          collectionItems: await toPublicItems(
            material.collectionItems,
            services,
          ),
          description: material.description,
          id: material.id,
          images: await toImages(material.images, services),
          leadImage: await toImage(material.leadImage, services),
          name: material.name,
          productCount: material.productCount,
          products: await toProducts(material.products, services),
          slug: material.slug,
          specific: material.specific
            ? {
                description: material.specific.description,
                id: material.specific.id,
                materialId: material.specific.materialId,
                name: material.specific.name,
                slug: material.specific.slug,
              }
            : null,
          specifics: await Promise.all(
            material.specifics.map(async (specific) => ({
              collectionItemCount: specific.collectionItemCount,
              description: specific.description,
              id: specific.id,
              leadImage: await toImage(specific.leadImage, services),
              materialId: specific.materialId,
              name: specific.name,
              productCount: specific.productCount,
              slug: specific.slug,
            })),
          ),
        },
        200,
      );
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/products/{typeSlug}",
      operationId: "listProductsOfType",
      summary: "List every product of a type",
      description:
        "Approved public products and your own, by name. An unknown type returns an empty list.",
      tags: ["Catalog"],
      security,
      middleware: [read],
      request: { params: z.object({ typeSlug: slugParam("typeSlug") }) },
      responses: {
        ...ok(z.array(ProductSchema), "Products."),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const products = await services.catalog.listProducts(
        context.req.valid("param").typeSlug,
        context.get("userActor"),
      );
      return context.json(await toProducts(products, services), 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/products/{typeSlug}/{productSlug}/items",
      operationId: "listProductCollectionItems",
      summary: "List collection items of a product",
      description: "Items of this product in collections you can see.",
      tags: ["Catalog"],
      security,
      middleware: [read],
      request: {
        params: z.object({
          productSlug: slugParam("productSlug"),
          typeSlug: slugParam("typeSlug"),
        }),
      },
      responses: {
        ...ok(z.array(PublicItemSchema), "Items."),
        ...notFoundResponse,
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const viewer = context.get("userActor");
      const { productSlug, typeSlug } = context.req.valid("param");
      const product = await services.catalog.getProduct(
        typeSlug,
        productSlug,
        viewer,
      );
      if (!product) return context.json({ error: "not_found" }, 404);
      const items = await services.collections.listProductItems(
        product.id,
        viewer,
      );
      return context.json(await toPublicItems(items, services), 200);
    },
    validationHook,
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/search",
      operationId: "searchPublic",
      summary: "Search the site",
      description:
        "Searches public products, collections, makers, people, materials, and resources, as the web search page does.",
      tags: ["Public"],
      security,
      middleware: [read],
      request: {
        query: z.object({
          group: z
            .enum(searchGroups)
            .optional()
            .openapi({ param: { in: "query", name: "group" } }),
          page: z.coerce
            .number()
            .int()
            .min(1)
            .default(1)
            .openapi({ param: { in: "query", name: "page" } }),
          query: z
            .string()
            .max(SEARCH_QUERY_MAX_LENGTH)
            .openapi({ param: { in: "query", name: "query" } }),
        }),
      },
      responses: {
        ...ok(
          z
            .object({
              counts: z.record(z.string(), z.number().int()),
              items: z.array(SearchResultSchema),
              page: z.number().int(),
              pageSize: z.number().int(),
              total: z.number().int(),
            })
            .openapi("SearchResults"),
          "Matches and counts per group.",
        ),
        ...commonResponses,
      },
    }),
    async (context) => {
      const { services } = context.get("userRuntime");
      const result = await services.search.search({
        ...context.req.valid("query"),
        surface: "page",
      });
      return context.json(
        {
          counts: result.counts,
          items: result.items.map((item) => ({
            context: item.context,
            highlights: item.highlights,
            href: item.href,
            id: item.id,
            imageUrl: item.imageUrl,
            kind: item.kind,
            ownerIsProfilePublic: item.ownerIsProfilePublic,
            parentId: item.parentId,
            title: item.title,
          })),
          page: result.page,
          pageSize: result.pageSize,
          total: result.total,
        },
        200,
      );
    },
    validationHook,
  );
}
