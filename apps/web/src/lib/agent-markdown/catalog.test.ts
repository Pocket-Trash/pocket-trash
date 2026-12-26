import type {
  CatalogImage,
  CatalogProduct,
  CatalogProductTypeSummary,
  CatalogTerminologyAlias,
  PublicMakerSummary,
  PublicMaterialSummary,
  PublicUserCollectionItem,
  SearchResult,
} from "@package/services";
import { describe, expect, it, vi } from "vitest";
import type { PublicMakerPage } from "@/lib/catalog-api";
import type { PublicMaterialPage } from "@/lib/materials";
import {
  bockNibFixture,
  fountainCatalogOptions,
  fountainPenFixture,
  jowoNibFixture,
} from "@/pages/fountain-pen-test-fixtures";
import { markdownResponse } from "./response";

/** Logger stub. */
const logger = { error: vi.fn() };

/** Expiry of every signed test link: 2026-12-25T08:00:00.000Z. */
const expires = 1798185600;

/**
 * Builds a signed delivery address, as the server returns it.
 *
 * @param path - Object path under `images/`.
 * @returns Signed address.
 */
const signed = (path: string) =>
  `https://cdn.pocket-trash.app/images/${path}?token=abc&expires=${expires}&token_ignore_params=true&format=webp&quality=82`;

/**
 * Builds a stored image.
 *
 * @param overrides - Fields to change.
 * @returns Image.
 */
function image(overrides: Partial<CatalogImage> = {}): CatalogImage {
  return {
    contentType: "image/png",
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    deletedAt: null,
    deletedByClerkId: null,
    deletedByRole: null,
    fileName: "front.png",
    id: 1,
    objectPath: "storage-key/products/1/front.png",
    position: 0,
    size: 105118,
    url: signed("products/1/front.png"),
    ...overrides,
  };
}

/**
 * Builds a public product.
 *
 * @param overrides - Fields to change.
 * @returns Product.
 */
function product(overrides: Partial<CatalogProduct> = {}): CatalogProduct {
  return {
    aliases: [],
    approvalStatus: "approved",
    bearing: null,
    buttonDiameter: null,
    compatibleButtonId: null,
    compatibleButtonName: null,
    compatibleParts: [],
    compatiblePens: [],
    description: null,
    diameter: null,
    finishOptions: [],
    id: 1,
    imageCount: 1,
    images: [image()],
    includedInsert: null,
    includedPlate: null,
    isAdminPrivate: false,
    isPrivate: false,
    length: null,
    makerId: 10,
    makerName: "Autmog",
    makerSlug: "autmog",
    materials: [],
    name: "Pocket Pen",
    productLinks: [],
    productTypeId: 1,
    productTypeName: "Pen",
    productTypeSlug: "pen",
    refillModel: null,
    refillOfferings: [],
    slug: "pocket-pen",
    spinDiameter: null,
    thickness: null,
    thicknessWithButton: null,
    weight: null,
    width: null,
    ...overrides,
  } as unknown as CatalogProduct;
}

/**
 * Builds a public collection item.
 *
 * @param overrides - Fields to change.
 * @returns Collection item.
 */
function item(
  overrides: Partial<PublicUserCollectionItem> = {},
): PublicUserCollectionItem {
  return {
    collectionId: 1000,
    collectionItemId: 1006,
    collectionName: "Roy's Collection",
    displayName: "My Pocket Pen",
    images: [],
    ownerIsProfilePublic: true,
    ownerUserId: 1000,
    ownerUsername: "roy",
    productImages: [image({ url: signed("products/1/item.png") })],
    ...overrides,
  } as unknown as PublicUserCollectionItem;
}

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

/** Product types the products page groups. */
const productTypes = [
  { isPartOrAccessory: false, name: "Pen", slug: "pen" },
  { isPartOrAccessory: false, name: "Spinner", slug: "spinner" },
  { isPartOrAccessory: true, name: "Spinner Button", slug: "spinner-button" },
  { isPartOrAccessory: false, name: "Slider", slug: "slider" },
] as CatalogProductTypeSummary[];

/** No search was run. */
const idle = { items: [], status: "idle" } as const;

describe("products Markdown", () => {
  /** Thirteen pens, more than the page's first screen, and one spinner button. */
  const products = [
    ...Array.from({ length: 13 }, (_, index) =>
      product({
        id: index + 1,
        images: [image({ url: signed(`products/${index + 1}/a.png`) })],
        name: `Pen ${String(index + 1).padStart(2, "0")}`,
        slug: `pen-${index + 1}`,
      }),
    ),
    product({
      id: 100,
      makerId: 20,
      makerName: "Fidgetboy",
      makerSlug: "fidgetboy",
      name: "Brass Button",
      productTypeName: "Spinner Button",
      productTypeSlug: "spinner-button",
      slug: "brass-button",
    }),
  ];

  it("lists product types that have products, with parts apart", async () => {
    const { body } = await page("/products/", {
      directorySearch: idle,
      products,
      productTypes,
    });
    expect(body).toBe(
      [
        "# Products",
        "",
        "- [All Products](/products?view=all)",
        "- [Pens](/products?type=pen&view=all)",
        "",
        "## Parts and Accessories",
        "",
        "- [Spinner buttons](/products?type=spinner-button&view=all)",
        "",
      ].join("\n"),
    );
  });

  it("lists every matching product with view=all, and applies type and maker filters", async () => {
    const all = await page(
      "/products/",
      { aliases: [], directorySearch: idle, products, productTypes },
      { view: "all" },
    );
    expect(all.body).toContain("Results: 14");
    expect(all.body).toContain("- [Pen 13](/products/pen/pen-13)");

    const filtered = await page(
      "/products/",
      { aliases: [], directorySearch: idle, products, productTypes },
      { maker: [20], view: "all" },
    );
    expect(filtered.body).toContain("Results: 1");
    expect(filtered.body).toContain(
      "- [Brass Button](/products/spinner-button/brass-button) · Spinner buttons · Fidgetboy ·",
    );

    const byType = await page(
      "/products/",
      { aliases: [], directorySearch: idle, products, productTypes },
      { type: "pen", view: "all" },
    );
    expect(byType.body).toContain("Results: 13");
    expect(byType.body).not.toContain("Brass Button");

    const aliased = await page(
      "/products/",
      {
        aliases: [
          {
            canonicalKey: "spinner-button",
            canonicalNamespace: "product-type",
            isPreferred: true,
            label: "Clicker",
            makerId: 20,
          } as CatalogTerminologyAlias,
        ],
        directorySearch: idle,
        products,
        productTypes,
      },
      { maker: [20], view: "all" },
    );
    expect(aliased.body).toContain(
      "- [Brass Button](/products/spinner-button/brass-button) · Clicker · Fidgetboy ·",
    );
  });

  it("orders searched products by rank and drops products the search did not match", async () => {
    const { body } = await page(
      "/products/",
      {
        aliases: [],
        directorySearch: {
          items: [
            { id: 2, kind: "product" },
            { id: 100, kind: "product" },
          ] as SearchResult[],
          status: "ready",
        },
        products,
        productTypes,
      },
      { q: "pen", view: "all" },
    );
    expect(body).toContain("Results: 2");
    expect(body.indexOf("Pen 02")).toBeLessThan(body.indexOf("Brass Button"));
    expect(body).not.toContain("Pen 01");
  });

  it("explains a failed search", async () => {
    const { body } = await page(
      "/products/",
      {
        aliases: [],
        directorySearch: { items: [], status: "error" },
        products,
        productTypes,
      },
      { q: "pen", view: "all" },
    );
    expect(body).toContain("We couldn’t complete your search. Try again.");
  });

  it("shows each product's lead image only, and never an unsigned link", async () => {
    const { body } = await page(
      "/products/",
      {
        aliases: [],
        directorySearch: idle,
        products: [
          product({
            images: [
              image({ position: 1, url: signed("products/1/second.png") }),
              image({ position: 0, url: signed("products/1/first.png") }),
            ],
          }),
          product({
            id: 2,
            images: [
              image({
                url: "https://cdn.pocket-trash.app/images/unsigned.png",
              }),
            ],
            name: "Unsigned Pen",
            slug: "unsigned-pen",
          }),
        ],
        productTypes,
      },
      { view: "all" },
    );
    expect(body).toContain(
      `[Image of Pocket Pen](${signed("products/1/first.png")})`,
    );
    expect(body).not.toContain("second.png");
    expect(body).not.toContain("unsigned.png");
    expect(body).toContain(
      "- [Unsigned Pen](/products/pen/unsigned-pen) · Pens · Autmog\n",
    );
  });
});

describe("product detail Markdown", () => {
  it("lists every live image with its link, file name, subject, original type and size, and expiry", async () => {
    const { body } = await page("/products/$productTypeSlug/$productSlug", {
      collectionItems: [],
      product: product({
        images: [
          image({
            fileName: "back.jpg",
            contentType: "image/jpeg",
            position: 1,
            size: 2048,
            url: signed("products/1/back.jpg"),
          }),
          image({ position: 0 }),
          image({
            deletedAt: new Date(),
            fileName: "trashed.png",
            position: 2,
          }),
          image({
            fileName: "unsigned.png",
            position: 3,
            url: "https://cdn.pocket-trash.app/images/unsigned.png",
          }),
        ],
      }),
    });
    expect(body).toContain(
      [
        "## Images",
        "",
        `1. ![Image of Pocket Pen](${signed("products/1/front.png")})`,
        "   File: front.png",
        "   Original file: image/png, 102.7 kB",
        `2. ![Image of Pocket Pen](${signed("products/1/back.jpg")})`,
        "   File: back.jpg",
        "   Original file: image/jpeg, 2 kB",
        "3. Image of Pocket Pen",
        "   File: unsigned.png",
        "   Original file: image/png, 102.7 kB",
        "",
        "Image links expire at 2026-12-25T08:00:00.000Z. Request this page again for new links.",
      ].join("\n"),
    );
    expect(body).not.toContain("trashed.png");
    expect(body).not.toContain(
      "https://cdn.pocket-trash.app/images/unsigned.png",
    );
  });

  it("returns the Markdown 404 for a private or unapproved product", async () => {
    for (const hidden of [
      { isPrivate: true },
      { isAdminPrivate: true },
      { approvalStatus: "pending" as const },
    ]) {
      const { status } = await page("/products/$productTypeSlug/$productSlug", {
        collectionItems: [],
        product: product(hidden),
      });
      expect(status).toBe(404);
    }
  });

  it("cleans the description as the page does, escapes names, and prints no account, storage or moderation fields", async () => {
    const { body } = await page("/products/$productTypeSlug/$productSlug", {
      collectionItems: [],
      product: {
        ...product({
          description:
            "Hello <b>bold</b><!-- hidden --> ![x](https://evil.test/x.png) [bad](javascript:alert(1)) [ok](https://ok.test)",
          makerName: "Maker [x](https://evil.test)",
          name: "# Pen <script>",
        }),
        ownerClerkId: "user_secret",
      },
    });
    expect(body).toContain("# \\# Pen \\<script\\>");
    expect(body).toContain(
      "[Maker \\[x\\](https://evil.test)](/makers/autmog)",
    );
    expect(body).toContain("[ok](https://ok.test)");
    for (const leaked of [
      "<b>",
      "<!--",
      "evil.test/x.png",
      "javascript:",
      "user_secret",
      "storage-key",
      "approved",
    ])
      expect(body).not.toContain(leaked);
  });

  it("names item owners only when their profile is public", async () => {
    const { body } = await page("/products/$productTypeSlug/$productSlug", {
      collectionItems: [
        item(),
        item({
          collectionItemId: 1007,
          displayName: "Hidden Owner Pen",
          ownerIsProfilePublic: false,
          ownerUsername: null,
        }),
      ],
      product: product(),
    });
    expect(body).toContain(
      "- [My Pocket Pen](/collections/1000/1000/1006) · [Roy's Collection](/collections/1000/1000) · roy ·",
    );
    expect(body).toContain(
      "- [Hidden Owner Pen](/collections/1000/1000/1007) · [Roy's Collection](/collections/1000/1000) · Private user ·",
    );
  });
});

describe("maker and material Markdown", () => {
  /** Thirty products, more than one page on the site. */
  const many = Array.from({ length: 30 }, (_, index) =>
    product({
      id: index + 1,
      name: `Pen ${index + 1}`,
      slug: `pen-${index + 1}`,
    }),
  );

  it("lists all of a maker's public products and collection items", async () => {
    const maker = {
      collectionItems: [item()],
      description: "Makes **pens**.",
      id: 10,
      images: [
        image({ fileName: "shop.png", url: signed("makers/10/shop.png") }),
      ],
      name: "Autmog",
      products: many,
      rootUrl: "javascript:alert(1)",
      slug: "autmog",
    } as unknown as PublicMakerPage;
    const { body } = await page("/makers/$slug", {
      maker,
      mapEnabled: false,
    });
    expect(body).toContain("Makes **pens**.");
    expect(body).toContain(
      `1. ![Autmog maker image](${signed("makers/10/shop.png")})`,
    );
    expect(body).toContain("- [Pen 30](/products/pen/pen-30) · Pen · Autmog");
    expect(body).toContain("- [My Pocket Pen](/collections/1000/1000/1006)");
    expect(body).not.toContain("Visit maker website");
  });

  it("lists makers with counts and lead images", async () => {
    const makers = [
      {
        collectionItemCount: 2,
        id: 10,
        images: [image({ url: signed("makers/10/a.png") })],
        name: "Autmog",
        productCount: 5,
        slug: "autmog",
      },
    ] as unknown as PublicMakerSummary[];
    const { body } = await page("/makers/", { directorySearch: idle, makers });
    expect(body).toContain(
      `- [Autmog](/makers/autmog) · Products: 5 · Collection items: 2 · [Autmog maker image](${signed("makers/10/a.png")})`,
    );
  });

  it("names an alloy's images after the alloy", async () => {
    const material = {
      collectionItemCount: 0,
      collectionItems: [],
      description: null,
      id: 3000,
      images: [
        image({
          materialSpecificId: 3001,
          url: signed("materials/3000/a.png"),
        }),
      ],
      leadImage: null,
      name: "Titanium",
      productCount: 30,
      products: many,
      slug: "titanium",
      specific: null,
      specifics: [{ id: 3001, name: "6Al-4V", slug: "6al-4v" }],
    } as unknown as PublicMaterialPage;
    const { body } = await page("/materials/$materialSlug", material);
    expect(body).toContain(
      `1. ![Image of 6Al-4V](${signed("materials/3000/a.png")})`,
    );
    expect(body).toContain("- [6Al-4V](/materials/titanium/6al-4v)");
    expect(body).toContain("- [Pen 30](/products/pen/pen-30)");
  });

  it("groups materials by initial", async () => {
    const materials = [
      {
        collectionItemCount: 1,
        id: 1,
        leadImage: null,
        name: "Brass",
        productCount: 2,
        slug: "brass",
      },
      {
        collectionItemCount: 0,
        id: 2,
        leadImage: null,
        name: "Titanium",
        productCount: 3,
        slug: "titanium",
      },
    ] as unknown as PublicMaterialSummary[];
    const { body } = await page("/materials/", {
      directorySearch: idle,
      materials,
    });
    expect(body).toContain(
      "## B\n\n- [Brass](/materials/brass) · Products: 2 · Collection items: 1",
    );
    expect(body).toContain("## T\n\n- [Titanium](/materials/titanium)");
  });
});

describe("fountain pen and nib Markdown", () => {
  it("lists model facts, section options and nib links, and escapes notes", async () => {
    const { body } = await page("/products/$productTypeSlug/$productSlug", {
      collectionItems: [],
      fountainPenOptions: fountainCatalogOptions.fountainPenOptions,
      nibModels: [bockNibFixture, jowoNibFixture].map(({ id, name, slug }) => ({
        id,
        name,
        slug,
      })),
      product: {
        ...fountainPenFixture,
        fountainPen: fountainPenFixture.fountainPen && {
          ...fountainPenFixture.fountainPen,
          capabilityNotes: "Fits [x](javascript:alert(1)) <b>",
        },
      },
    });
    expect(body).toContain("## Body and capabilities");
    expect(body).toContain(
      "- Supported filling mechanisms: Cartridge/converter",
    );
    expect(body).toContain(
      "- Default nib model: [FPR #6 JoWo-compatible Steel](/products/nib/fpr-6-jowo-compatible-steel)",
    );
    expect(body).toContain(
      "- Capability notes: Fits \\[x\\](javascript:alert(1)) \\<b\\>",
    );
    expect(body).toContain(
      [
        "### Bock section",
        "",
        "- Mounting interface: Bock 250 housing",
        "- Included nib: No included nib",
        "- Compatible nib models: [Bock 250 Titanium](/products/nib/bock-250-titanium)",
      ].join("\n"),
    );
  });

  it("lists a slider's magnet layout and grades, and a pen part's roles", async () => {
    const slider = await page("/products/$productTypeSlug/$productSlug", {
      collectionItems: [],
      product: product({
        magnetConfiguration: { sideA: ["N52", null], sideB: null },
        magnetLayout: "2x2",
        productTypeName: "Slider",
        productTypeSlug: "slider",
      }),
    });
    expect(slider.body).toContain("- Magnet layout: 2×2");
    expect(slider.body).toContain(
      "- Magnet configuration: Half A: N52 · Empty",
    );

    const clip = await page("/products/$productTypeSlug/$productSlug", {
      collectionItems: [],
      product: product({
        penPartRoles: ["top-cap"],
        productTypeName: "Pen Clip",
        productTypeSlug: "pen-clip",
      }),
    });
    expect(clip.body).toContain(
      "- Product type: Pen Clip · Clip · Top cap · One part, multiple roles",
    );
  });

  it("links the parts a pen part operates and groups compatible parts by role", async () => {
    const mechanism = product({
      id: 2,
      name: "Click Mechanism",
      productTypeName: "Pen Mechanism",
      productTypeSlug: "pen-mechanism",
      slug: "click-mechanism",
    });
    const actuator = product({
      id: 3,
      name: "Knock",
      productTypeName: "Pen Actuator",
      productTypeSlug: "pen-actuator",
      slug: "knock",
    });
    const { body } = await page("/products/$productTypeSlug/$productSlug", {
      collectionItems: [],
      product: product({
        actuatedMechanisms: [mechanism],
        actuatingParts: [actuator],
        compatibleParts: [
          {
            ...actuator,
            actuatedMechanisms: [mechanism],
            requiresCustomization: true,
          },
        ],
        name: "Pen Part",
        productTypeName: "Pen Actuator",
        productTypeSlug: "pen-actuator",
      }),
    });
    expect(body).toContain(
      [
        "- Actuates: [Click Mechanism](/products/pen-mechanism/click-mechanism) · Mechanism",
        "- Actuated by: [Knock](/products/pen-actuator/knock) · Actuator",
      ].join("\n"),
    );
    expect(body).toContain(
      [
        "### Pen actuator (e.g. bolt pin, button)",
        "",
        "- [Knock](/products/pen-actuator/knock) · Actuator · Actuates: [Click Mechanism](/products/pen-mechanism/click-mechanism) · Mechanism · Customization required",
      ].join("\n"),
    );
  });
});
