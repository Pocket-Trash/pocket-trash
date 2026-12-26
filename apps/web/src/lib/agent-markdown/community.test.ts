import type {
  CatalogImage,
  CatalogProduct,
  CatalogTerminologyAlias,
  PublicUserCollectionItem,
  SearchResult,
  UserCollectionSummary,
} from "@package/services";
import { describe, expect, it, vi } from "vitest";
import type { PublicCollectionOwnerWithItems } from "@/lib/catalog-api";
import { markdownResponse } from "./response";

/** Logger stub. */
const logger = { error: vi.fn() };

/**
 * Builds a signed delivery address, as the server returns it.
 *
 * @param path - Object path under `images/`.
 * @returns Signed address.
 */
const signed = (path: string) =>
  `https://cdn.pocket-trash.app/images/${path}?token=abc&expires=1798185600&token_ignore_params=true&format=webp`;

/**
 * Builds a stored image.
 *
 * @param path - Object path under `images/`.
 * @param overrides - Fields to change.
 * @returns Image.
 */
const image = (path: string, overrides: Partial<CatalogImage> = {}) =>
  ({
    contentType: "image/jpeg",
    deletedAt: null,
    fileName: `${path.split("/").at(-1)}`,
    id: 1,
    objectPath: `storage-key/${path}`,
    position: 0,
    size: 4096,
    url: signed(path),
    ...overrides,
  }) as CatalogImage;

/**
 * Builds a collection item.
 *
 * @param overrides - Fields to change.
 * @returns Item.
 */
function item(
  overrides: Partial<PublicUserCollectionItem> = {},
): PublicUserCollectionItem {
  return {
    approvalStatus: "approved",
    bearing: null,
    collectionId: 1000,
    collectionIsPrivate: false,
    collectionItemId: 1006,
    collectionName: "Desk Carry",
    compatibleButtonName: null,
    description: null,
    displayName: "Brass Spinner",
    finishOption: null,
    images: [],
    isAdminPrivate: false,
    isPrivate: false,
    makerId: 10,
    makerName: "Autmog",
    makerSlug: "autmog",
    materials: [],
    name: "Brass Spinner",
    ownerIsProfilePublic: true,
    ownerUserId: 1000,
    ownerUsername: "roy",
    productId: 1,
    productImages: [image("products/1/a.jpg")],
    productSlug: "brass-spinner",
    productTypeName: "Spinner",
    productTypeSlug: "spinner",
    ...overrides,
  } as unknown as PublicUserCollectionItem;
}

/**
 * Builds a collection summary.
 *
 * @param overrides - Fields to change.
 * @returns Collection.
 */
function collection(
  overrides: Partial<UserCollectionSummary> = {},
): UserCollectionSummary {
  return {
    coverImage: null,
    coverImages: [],
    description: null,
    id: 1000,
    isAdminPrivate: false,
    isPrivate: false,
    itemCount: 2,
    name: "Desk Carry",
    ownerUserId: 1000,
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    ...overrides,
  } as UserCollectionSummary;
}

/** A private item inside the public collection. */
const privateItem = item({
  collectionItemId: 1007,
  displayName: "Secret Spinner",
  isPrivate: true,
});

/**
 * Formats one loaded route through the Markdown response.
 *
 * @param routeId - Route ID.
 * @param loaderData - Loader data.
 * @param search - Parsed search values.
 * @returns Status and body.
 */
async function page(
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
  return { body: (await response?.text()) ?? "", status: response?.status };
}

/** No search was run. */
const idle = { items: [], status: "idle" } as const;

/**
 * Builds an owner with collections and items.
 *
 * @param overrides - Fields to change.
 * @returns Owner.
 */
const owner = (overrides: Partial<PublicCollectionOwnerWithItems> = {}) =>
  ({
    collections: [collection()],
    imageUrl: "https://img.clerk.com/avatar.png",
    isProfilePublic: true,
    itemCount: 2,
    items: [item(), privateItem],
    publishTrends: true,
    userId: 1000,
    username: "roy",
    ...overrides,
  }) as PublicCollectionOwnerWithItems;

describe("collections directory Markdown", () => {
  it("lists public collections with public item counts and owner names by profile", async () => {
    const { body } = await page("/collections/", {
      directorySearch: idle,
      owners: [
        owner(),
        owner({
          collections: [
            collection({ id: 2000, name: "Hidden Owner", ownerUserId: 2000 }),
            collection({
              id: 2001,
              isPrivate: true,
              name: "Private One",
              ownerUserId: 2000,
            }),
          ],
          isProfilePublic: false,
          items: [
            item({
              collectionId: 2000,
              collectionItemId: 2006,
              ownerUserId: 2000,
            }),
          ],
          userId: 2000,
          username: "secret-name",
        }),
      ],
    });
    expect(body).toContain(
      "- [Desk Carry](/collections/1000/1000) · Collection items: 1 · roy",
    );
    expect(body).toContain(
      "- [Hidden Owner](/collections/2000/2000) · Collection items: 1 · Private user",
    );
    expect(body).not.toContain("secret-name");
    expect(body).not.toContain("Private One");
    expect(body).not.toContain("img.clerk.com");
  });

  it("applies filters and search ranking", async () => {
    const owners = [
      owner({
        collections: [
          collection(),
          collection({
            id: 1001,
            name: "Pens Only",
            updatedAt: new Date("2026-12-10"),
          }),
        ],
        items: [
          item(),
          item({
            collectionId: 1001,
            collectionItemId: 1010,
            productTypeSlug: "pen" as never,
          }),
        ],
      }),
    ];
    const filtered = await page(
      "/collections/",
      { directorySearch: idle, owners },
      { type: "spinner" },
    );
    expect(filtered.body).toContain("Results: 1");
    expect(filtered.body).not.toContain("Pens Only");

    const searched = await page(
      "/collections/",
      {
        directorySearch: {
          items: [{ id: 1001, kind: "collection" }] as SearchResult[],
          status: "ready",
        },
        owners,
      },
      { q: "pens" },
    );
    expect(searched.body).toContain("Results: 1");
    expect(searched.body).toContain("[Pens Only]");
  });
});

describe("collection Markdown", () => {
  /** Loaded collection with one public and one private item. */
  const loaded = {
    aliases: [] as CatalogTerminologyAlias[],
    collection: collection({ description: "Daily <i>carry</i>" }),
    directorySearch: idle,
    items: [item(), privateItem],
    ownerIsProfilePublic: true,
    ownerUsername: "roy",
  };

  it("lists every public item and counts only public items", async () => {
    const many = Array.from({ length: 40 }, (_, index) =>
      item({ collectionItemId: 3000 + index, displayName: `Spinner ${index}` }),
    );
    const { body } = await page("/collections_/$userId/$collectionId", {
      ...loaded,
      items: [...many, privateItem],
    });
    expect(body).toContain("Collection items: 40");
    expect(body).toContain("- [Spinner 39](/collections/1000/1000/3039)");
    expect(body).not.toContain("Secret Spinner");
    expect(body).toContain("Daily carry");
    expect(body).toContain(
      `[Image of Spinner 0](${signed("products/1/a.jpg")})`,
    );
  });

  it("prints the private-user label for a private profile", async () => {
    const { body } = await page("/collections_/$userId/$collectionId", {
      ...loaded,
      ownerIsProfilePublic: false,
      ownerUsername: "secret-name",
    });
    expect(body).toContain("Owner: Private user");
    expect(body).not.toContain("secret-name");
  });

  it("lists every gallery image after the cover, and the maker's type name", async () => {
    const cover = image("collections/1000/cover.jpg", { id: 1, position: 0 });
    const { body } = await page("/collections_/$userId/$collectionId", {
      ...loaded,
      aliases: [
        {
          canonicalKey: "spinner",
          canonicalNamespace: "product-type",
          isPreferred: true,
          label: "Whirler",
          makerId: 10,
        } as CatalogTerminologyAlias,
      ],
      collection: collection({
        coverImage: cover,
        coverImages: [
          image("collections/1000/low.jpg", { id: 2, position: 1 }),
          cover,
          image("collections/1000/high.jpg", { id: 3, position: 2 }),
        ],
      }),
    });
    expect(body).toMatch(
      /1\. !\[[^\]]*\]\([^)]*cover\.jpg[^)]*\)[\s\S]*2\. !\[[^\]]*\]\([^)]*high\.jpg[^)]*\)[\s\S]*3\. !\[[^\]]*\]\([^)]*low\.jpg/,
    );
    expect(body).toContain("Whirler");
  });

  it("returns the Markdown 404 for a private collection", async () => {
    const { status } = await page("/collections_/$userId/$collectionId", {
      ...loaded,
      collection: collection({ isPrivate: true }),
    });
    expect(status).toBe(404);
  });
});

describe("collection item Markdown", () => {
  /** Loaded item with public and private metadata. */
  const loaded = {
    installedButton: null,
    installedInsert: null,
    installedPlate: null,
    item: item({
      description: "Mine <!-- x --> [link](javascript:alert(1))",
      images: [image("collections/1006/own.jpg", { position: 0 })],
      metadata: {
        notes: [
          {
            content: "Bought at a **show**.",
            id: "a",
            isPublic: true,
            name: "Story",
            position: 0,
          },
          {
            content: "Hidden note",
            id: "b",
            isPublic: false,
            name: "Private",
            position: 0,
          },
        ],
        pricePaid: { amountMinor: 12000, currencyCode: "USD", isPublic: false },
        statuses: { private: ["want_to_sell"], public: ["favorite"] },
      } as never,
    }),
    product: {
      id: 1,
      name: "Brass Spinner",
      productTypeSlug: "spinner",
      slug: "brass-spinner",
    } as CatalogProduct,
  };

  it("prints public metadata and every image, and nothing private", async () => {
    const { body } = await page(
      "/collections_/$userId/$collectionId_/$collectionItemId",
      loaded,
    );
    expect(body).toContain("## Status, prices, and notes");
    expect(body).toContain("- Favorite");
    expect(body).toContain("### Story\n\nBought at a **show**.");
    expect(body).toContain(
      `1. ![Image of Brass Spinner](${signed("collections/1006/own.jpg")})`,
    );
    expect(body).toContain("## Products\n\n1. ![Image of Brass Spinner]");
    for (const hidden of [
      "Hidden note",
      "sell",
      "Price paid",
      "120",
      "javascript:",
      "<!--",
      "storage-key",
    ])
      expect(body).not.toContain(hidden);
  });

  it("reports hidden installed components as unavailable, as the page does", async () => {
    const spinner = await page(
      "/collections_/$userId/$collectionId_/$collectionItemId",
      {
        ...loaded,
        item: item({
          compatibleButtonName: "Secret Button",
          installedButtonUnavailable: true,
        }),
        product: {
          ...loaded.product,
          thickness: { unit: "mm", value: "12" },
          width: { unit: "mm", value: "40" },
        },
      },
    );
    expect(spinner.body).toContain("Button: Unavailable component");
    expect(spinner.body).not.toContain("Secret Button");
    expect(spinner.body).toMatch(/Width: 40 ?mm/);
    expect(spinner.body).toMatch(/Thickness: 12 ?mm/);
    expect(spinner.body).not.toContain("Installed plate");

    const slider = await page(
      "/collections_/$userId/$collectionId_/$collectionItemId",
      {
        ...loaded,
        item: item({
          installedPlateUnavailable: true,
          productTypeSlug: "slider",
        }),
        product: { ...loaded.product, usesInserts: true },
      },
    );
    expect(slider.body).toContain("Installed plate: Unavailable component");
    expect(slider.body).toContain("Installed insert: No insert installed");
    expect(slider.body).not.toContain("Default Button");
  });

  it("prints a public price", async () => {
    const { body } = await page(
      "/collections_/$userId/$collectionId_/$collectionItemId",
      {
        ...loaded,
        item: {
          ...loaded.item,
          metadata: {
            pricePaid: {
              amountMinor: 12000,
              currencyCode: "USD",
              isPublic: true,
            },
            statuses: { private: [], public: [] },
          },
        },
      },
    );
    expect(body).toContain("Price paid: $120.00");
  });

  it("returns the Markdown 404 for a private item and for an item whose product is hidden", async () => {
    for (const data of [
      { ...loaded, item: privateItem },
      { ...loaded, item: item({ collectionIsPrivate: true }) },
      { ...loaded, item: item({ approvalStatus: "pending" }) },
      { ...loaded, product: null },
    ]) {
      const { body, status } = await page(
        "/collections_/$userId/$collectionId_/$collectionItemId",
        data,
      );
      expect(status).toBe(404);
      expect(body).not.toContain("Brass Spinner");
    }
  });
});

describe("profile Markdown", () => {
  it("prints the username, escaped", async () => {
    const { body } = await page("/users/$username_", { username: "[roy]" });
    expect(body).toBe("# \\[roy\\]\n");
  });

  it("links an owner's published trends only for a public profile", async () => {
    const shown = await page("/collections/$userId", owner());
    expect(shown.body).toContain("[Your Trends](/users/roy/trends)");
    expect(shown.body).toContain("Collection items: 1");
    const hidden = await page(
      "/collections/$userId",
      owner({ isProfilePublic: false }),
    );
    expect(hidden.body).toContain("# Private user");
    expect(hidden.body).not.toContain("roy");
  });
});
