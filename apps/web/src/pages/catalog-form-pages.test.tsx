import type { CatalogProduct, UserCollectionSummary } from "@package/services";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  CollectionAddPage,
  CollectionEditPage,
  CollectionFormPage,
  CollectionProductFields,
  collectionEditSubmissionMode,
  collectionProductTypeSupportsSerial,
  FinishOptionsEditor,
  PensAdminEditor,
  ProductEditor,
  ProductFormPage,
} from "./catalog-form-pages";
import { collectionFixture, productFixture } from "./catalog-test-fixtures";
import {
  bockNibFixture,
  fountainCatalogOptions,
  fountainPenFixture,
} from "./fountain-pen-test-fixtures";

vi.mock("@/hooks/use-pen-settings", () => ({
  /**
   * Returns the preferred currency for form fixtures.
   * @returns Stable preference fixture.
   */
  usePenSettings: () => ({ currency: "USD" }),
}));

vi.mock("@tanstack/react-router", () => ({
  /**
   * Returns a navigation spy.
   *
   * @returns The navigation spy.
   */
  useNavigate: () => vi.fn(),
}));

vi.mock("@clerk/tanstack-react-start", () => ({
  /**
   * Returns test authentication helpers.
   *
   * @returns Authentication state with a token spy.
   */
  useAuth: () => ({ getToken: vi.fn() }),
}));

vi.mock("@/components/app-shell", () => ({
  /**
   * Renders a minimal application shell for tests.
   *
   * @param props - Shell properties.
   * @param props.children - Nested page content.
   * @returns The test shell.
   */
  AppShell: ({
    children,
  }: {
    /** Nested page content. */
    children: React.ReactNode;
  }) => <div>{children}</div>,
}));

/**
 * Renders a minimal user shell for tests.
 *
 * @param props - User shell properties.
 * @param props.children - Nested page content.
 * @returns The test user shell.
 */
function MockUserPageShell({
  children,
}: {
  /** Nested page content. */
  children: React.ReactNode;
}) {
  return <div>{children}</div>;
}

vi.mock("@/components/user-page-shell", () => ({
  UserPageShell: MockUserPageShell,
}));

vi.mock("@/providers/locale-provider", () => ({
  /**
   * Provides locale data for page tests.
   *
   * @returns The stable test locale.
   */
  useLocale: () => ({ locale: "en-US" }),
  /**
   * Provides an optional locale for page tests.
   *
   * @returns The test locale.
   */
  useOptionalLocale: () => "en-US",
}));

describe("owned Pen collection rules", () => {
  it("offers serial numbers for approved serializable product types", () => {
    expect(collectionProductTypeSupportsSerial("pen")).toBe(true);
    expect(collectionProductTypeSupportsSerial("pen-tip")).toBe(true);
    expect(collectionProductTypeSupportsSerial("spinner-button")).toBe(true);
    expect(collectionProductTypeSupportsSerial("slider-plate")).toBe(true);
    expect(collectionProductTypeSupportsSerial("slider-insert")).toBe(false);
    expect(collectionProductTypeSupportsSerial("refill")).toBe(false);
  });
});

/**
 * Formats stable test copy.
 *
 * @param key - Localization key.
 * @param values - Values interpolated into the copy.
 * @returns The localized test copy.
 */
const t = (key: string, values: Readonly<Record<string, unknown>> = {}) =>
  key === "web.catalog.finishPreview" ? String(values.finish) : key;
/** Empty custom-finish selection used by form tests. */
const emptyCustomFinish = {
  colorEffectId: null,
  colorEffectSlug: null,
  colorIds: [],
  finishIds: [],
  patternId: null,
};
/** Empty catalog option lists used by form tests. */
const emptyCatalogOptions = {
  colorEffects: [],
  colors: [],
  finishes: [],
  makers: [],
  mechanisms: [],
  materials: [],
  patterns: [],
  productTypes: [],
  relationshipProducts: [],
  spinnerButtons: [],
};
/** Product-type image metadata used by form tests. */
const productTypeImage = {
  imageAlt: "No image set",
  imageUrl: "https://cdn.pocket-trash.app/assets/static/no-image.png",
} as const;

describe("collection deletion choices", () => {
  it("keeps collection creation in a single column", () => {
    const html = renderToStaticMarkup(createElement(CollectionFormPage));

    expect(html).not.toContain("lg:grid-cols-2");
  });

  it("renders all outcomes with the affected item count", () => {
    const collection: UserCollectionSummary = {
      canAdminister: false,
      canEdit: true,
      coverImage: null,
      coverImages: [],
      createdAt: new Date(0),
      description: null,
      id: 1000,
      isAdminPrivate: false,
      isOwner: true,
      isPrivate: false,
      itemCount: 2,
      name: "Source",
      ownerUserId: 1000,
      updatedAt: new Date(0),
    };
    const html = renderToStaticMarkup(
      createElement(CollectionFormPage, {
        collection,
        deletion: { destinations: [], itemCount: 2 },
      }),
    );

    expect(html).toContain('value="archive"');
    expect(html).toContain('value="delete"');
    expect(html).toContain('value="move"');
    expect(html).toContain("Collection items: 2");
    expect(html).toContain("lg:grid-cols-2");
    expect(html).not.toContain("lg:col-start-2");
    expect(html.match(/<form/g)).toHaveLength(2);
    expect(html).toContain(">Cancel</button>");
  });
});

describe("finish option editor", () => {
  it("renders removable components and accessible ordering controls", () => {
    const html = renderToStaticMarkup(
      createElement(FinishOptionsEditor, {
        onChange: vi.fn(),
        onOptionsChange: vi.fn(),
        options: {
          colorEffects: [
            { id: 1000, name: "Solid", slug: "solid" },
            { id: 1001, name: "Fade", slug: "fade" },
          ],
          colors: [
            { id: 1000, name: "Blue", slug: "blue" },
            { id: 1001, name: "Purple", slug: "purple" },
          ],
          finishes: [{ id: 1000, name: "Anodized", slug: "anodized" }],
          makers: [],
          mechanisms: [],
          materials: [],
          patterns: [{ id: 1002, name: "Honeycomb", slug: "honeycomb" }],
          productTypes: [],
          relationshipProducts: [],
          spinnerButtons: [],
        },
        t,
        value: [
          {
            colorEffectId: 1001,
            colorEffectSlug: "fade",
            colorIds: [1000, 1001],
            finishIds: [1000],
            patternId: 1002,
          },
        ],
      }),
    );

    expect(html).toContain('aria-label="web.catalog.field.finishes"');
    expect(html).toContain('aria-label="web.action.close: Anodized"');
    expect(html).toContain('aria-label="web.action.close: Blue"');
    expect(html).toContain('aria-label="web.slider.appearance.pattern"');
    expect(html).toContain('value="Honeycomb"');
    expect(html).toContain("web.action.moveFinishOptionUp");
    expect(html).toContain("web.action.moveFinishOptionDown");
    expect(html).toContain("web.action.removeFinishOption");
    expect(html).toContain(
      "Anodized · Blue → Purple web.catalog.colorEffect.fade · Honeycomb",
    );
  });

  it("renders the owned material and product finish choices", () => {
    const product: CatalogProduct = {
      aliases: [],
      approvalStatus: "approved",
      bearing: null,
      buttonDiameter: null,
      clickCount: null,
      canAdminister: false,
      canEdit: true,
      compatibleButtonId: null,
      compatibleButtonName: null,
      compatiblePens: [],
      refillCompatibility: [],
      compatibleParts: [],
      createdAt: new Date(0),
      description: null,
      diameter: null,
      finishOptions: [
        {
          colorEffect: null,
          colors: [],
          finishes: [{ id: 1001, name: "Polished", slug: "polished" }],
          id: 1002,
          pattern: null,
        },
      ],
      imageCount: 0,
      images: [],
      includedInsert: null,
      includedPlate: null,
      id: 1000,
      length: null,
      makerId: 1000,
      makerName: "Maker",
      makerSlug: "maker",
      productLinks: [],
      makerUrl: null,
      magnetLayout: null,
      usesInserts: null,
      materials: [
        {
          assignmentId: 1000,
          weight: null,
          materials: [
            { specific: null, id: 1000, name: "Bronze", slug: "bronze" },
          ],
        },
      ],
      name: "Spinner",
      refillModel: null,
      refillOfferings: [],
      ownerClerkId: "user_test",
      isAdminPrivate: false,
      isPrivate: false,
      productTypeId: 1000,
      productTypeName: "Spinner",
      productTypeSlug: "spinner",
      slug: "spinner",
      spinDiameter: null,
      thickness: null,
      thicknessWithButton: null,
      updatedAt: new Date(0),
      weight: null,
      width: null,
    };
    const html = renderToStaticMarkup(
      createElement(CollectionProductFields, {
        customFinish: emptyCustomFinish,
        finish: { id: 1002, name: "Polished" },
        material: { id: 1000, name: "Bronze", slug: "bronze" },
        onCustomFinishChange: vi.fn(),
        onFinishChange: vi.fn(),
        onMaterialChange: vi.fn(),
        onOptionsChange: vi.fn(),
        options: emptyCatalogOptions,
        product,
        t,
      }),
    );

    expect(html).toContain('aria-label="web.catalog.field.materials"');
    expect(html).toContain('aria-label="web.action.close: Bronze"');
    expect(html).toContain('aria-label="web.action.close: Polished"');
  });

  it("renders a single private custom finish editor with ordered colors", () => {
    const product = productFixture(1000, "Spinner", "spinner");
    const html = renderToStaticMarkup(
      createElement(CollectionProductFields, {
        customFinish: {
          colorEffectId: 10,
          colorEffectSlug: "fade",
          colorIds: [22, 21],
          finishIds: [31],
          patternId: null,
        },
        finish: {
          id: "custom",
          name: "web.collections.finishChoice.custom",
        },
        material: { id: 1000, name: "Bronze", slug: "bronze" },
        onCustomFinishChange: vi.fn(),
        onFinishChange: vi.fn(),
        onMaterialChange: vi.fn(),
        onOptionsChange: vi.fn(),
        options: {
          ...emptyCatalogOptions,
          colorEffects: [{ id: 10, name: "Fade", slug: "fade" }],
          colors: [
            { id: 21, name: "Blue", slug: "blue" },
            { id: 22, name: "Purple", slug: "purple" },
          ],
          finishes: [{ id: 31, name: "Polished", slug: "polished" }],
        },
        product,
        t,
      }),
    );

    expect(html).toContain(
      "Polished · Purple → Blue web.catalog.colorEffect.fade",
    );
    expect(html).toContain("web.action.addFinish");
    expect(html).toContain("web.action.addColor");
    expect(html).not.toContain("web.action.addFinishOption");
  });

  it("restores independent spinner and installed button fields", () => {
    const spinner = productFixture(1000, "Spinner", "spinner");
    const button = productFixture(2000, "Button", "spinner-button");
    const buttonItem = collectionFixture(20, button, 2001);
    const spinnerItem = {
      ...collectionFixture(10, spinner, 1001),
      installedButtonId: buttonItem.collectionItemId,
    };

    const html = renderToStaticMarkup(
      createElement(CollectionEditPage, {
        buttonProducts: [button],
        collections: [
          {
            coverImage: null,
            coverImages: [],
            createdAt: new Date(0),
            description: null,
            id: 1000,
            isAdminPrivate: false,
            isPrivate: false,
            itemCount: 2,
            name: "Test collection",
            ownerUserId: 1,
            updatedAt: new Date(0),
          },
        ],
        item: spinnerItem,
        options: emptyCatalogOptions,
        ownedButtons: [buttonItem],
        product: spinner,
      }),
    );

    expect(html).toContain(">Materials and finish: Spinner</legend>");
    expect(html).toContain(">Materials and finish: Button</legend>");
    expect(html).toContain(">Ownership history</legend>");
  });

  it("offers only available slider components and restores the installed assembly", () => {
    const slider = {
      ...productFixture(3000, "Slider", "slider"),
      usesInserts: true,
    };
    const plate = productFixture(3001, "Plate", "slider-plate");
    const insert = productFixture(3002, "Insert", "slider-insert");
    const sliderItem = {
      ...collectionFixture(30, slider, 3001),
      installedPlateId: 31,
    };
    const plateItem = collectionFixture(31, plate, 3002);
    const insertItem = collectionFixture(32, insert, 3003);
    const busyPlate = {
      ...collectionFixture(33, plate, 3004),
      displayName: "Busy plate",
      installedOnSliderId: 999,
    };

    const html = renderToStaticMarkup(
      createElement(CollectionEditPage, {
        buttonProducts: [],
        collections: [],
        item: sliderItem,
        options: emptyCatalogOptions,
        ownedButtons: [],
        ownedSliderComponents: [plateItem, insertItem, busyPlate],
        product: slider,
      }),
    );

    expect(html).toContain("Installed plate");
    expect(html).toContain("Installed insert");
    expect(html).toContain("Plate");
    expect(html).not.toContain("Busy plate");
  });
});

describe("collection edit submission", () => {
  it("allows pending images to upload without valid legacy details", () => {
    expect(collectionEditSubmissionMode(false, 0)).toBe("disabled");
    expect(collectionEditSubmissionMode(false, 3)).toBe("upload");
    expect(collectionEditSubmissionMode(true, 0)).toBe("save");
  });
});

describe("collection item deletion", () => {
  it("shows one confirmed deletion control to owners and authorized staff", () => {
    const product = productFixture(1008, "Delete me", "spinner");
    const item = collectionFixture(40, product, 1009);
    const props = {
      buttonProducts: [],
      collections: [],
      options: emptyCatalogOptions,
      ownedButtons: [],
      product,
    };
    const ownerHtml = renderToStaticMarkup(
      createElement(CollectionEditPage, {
        ...props,
        item: { ...item, isOwner: true },
      }),
    );
    const adminHtml = renderToStaticMarkup(
      createElement(CollectionEditPage, {
        ...props,
        item: {
          ...item,
          canAdminister: true,
          isOwner: false,
        },
      }),
    );
    const strangerHtml = renderToStaticMarkup(
      createElement(CollectionEditPage, {
        ...props,
        item: { ...item, canEdit: false, isOwner: false },
      }),
    );

    expect(ownerHtml.match(/>Permanently delete item<\/button>/g)).toHaveLength(
      1,
    );
    expect(ownerHtml).not.toContain('maxLength="1000"');
    expect(adminHtml).toContain("Permanently delete item");
    expect(adminHtml.match(/>Permanently delete item<\/button>/g)).toHaveLength(
      1,
    );
    expect(strangerHtml).not.toContain("Permanently delete item");
  });
});

describe("product form conditional fields", () => {
  it("renders ordered product links with add, move, and remove controls", () => {
    const product = productFixture(1003, "Linked product", "spinner");
    product.productLinks = [
      {
        id: 2000,
        isValid: true,
        position: 0,
        url: "https://maker.example/linked-product",
      },
      {
        id: 2001,
        isValid: false,
        position: 1,
        url: "https://stockist.example/linked-product",
      },
    ];

    const html = renderToStaticMarkup(
      createElement(ProductEditor, {
        initialProduct: product,
        options: emptyCatalogOptions,
        productTypeSlug: "spinner",
      }),
    );

    expect(html).toContain('name="productLinks.0"');
    expect(html).toContain('name="productLinks.1"');
    expect(html).toContain("https://maker.example/linked-product");
    expect(html).toContain("https://stockist.example/linked-product");
    expect(html).toContain("Add product link");
    expect(html).toContain("Move product link 1 up");
    expect(html).toContain("Move product link 2 down");
    expect(html).toContain("Remove product link 1");
  });

  it("renders the product and lookup slug previews as read-only inputs", () => {
    const html = renderToStaticMarkup(
      createElement(ProductEditor, {
        initialProduct: productFixture(1004, "Test product", "spinner"),
        options: emptyCatalogOptions,
        productTypeSlug: "spinner",
      }),
    );
    const slugInputs = html.match(
      /<input(?=[^>]*aria-label="Slug")(?=[^>]*readOnly="")(?=[^>]*value="[^"]*")[^>]*>/gu,
    );

    expect(slugInputs).toContainEqual(
      expect.stringContaining('value="test-product"'),
    );
    expect(slugInputs).toContainEqual(expect.stringContaining('value=""'));
  });

  it.each(["spinner", "spinner-button"] as const)(
    "renders spinner-only fields correctly for %s add and edit forms",
    (productTypeSlug) => {
      const product = productFixture(1005, "Test product", productTypeSlug);
      const props = {
        options: {
          ...emptyCatalogOptions,
          productTypes: [
            {
              id: product.productTypeId,
              ...productTypeImage,
              isPartOrAccessory: false,
              name: product.productTypeName,
              slug: productTypeSlug,
            },
          ],
        },
        productTypeSlug,
      };
      const addHtml = renderToStaticMarkup(createElement(ProductEditor, props));
      const editHtml = renderToStaticMarkup(
        createElement(ProductEditor, { ...props, initialProduct: product }),
      );

      for (const html of [addHtml, editHtml]) {
        expect(html).toContain("lg:grid-cols-2");
        expect(html).toContain("lg:col-span-2");
        expect(html).toContain(">Cancel</button>");
        expect(html).toContain("0 / 5,000 characters");
        if (productTypeSlug === "spinner") {
          expect(html).toContain('aria-label="Bearing"');
          expect(html).toContain('aria-label="Spin diameter"');
        } else {
          expect(html).not.toContain('aria-label="Bearing"');
          expect(html).not.toContain('aria-label="Spin diameter"');
        }
      }
    },
  );

  it.each(["slider", "slider-plate", "slider-insert"] as const)(
    "renders exhaustive slider catalog fields for %s",
    (productTypeSlug) => {
      const product = productFixture(1010, "Slider product", productTypeSlug);
      const relationshipProduct = productFixture(
        1011,
        "Matched plates",
        "slider-plate",
      );
      const html = renderToStaticMarkup(
        createElement(ProductEditor, {
          initialProduct: product,
          options: {
            ...emptyCatalogOptions,
            makers: [
              {
                description: null,
                id: product.makerId,
                images: [],
                links: [],
                logo: { dark: null, light: null },
                phone: null,
                location: null,
                name: product.makerName,
                rootUrl: null,
                slug: "slider-maker",
              },
            ],
            productTypes: [
              {
                id: product.productTypeId,
                ...productTypeImage,
                isPartOrAccessory: productTypeSlug !== "slider",
                name: product.productTypeName,
                slug: productTypeSlug,
              },
            ],
            relationshipProducts: [relationshipProduct],
          },
          productTypeSlug,
        }),
      );

      expect(html).not.toContain("Compatibility families");
      expect(html).not.toContain("Reviewed advisory");
      expect(html).toContain("Maker terminology");
      expect(html).toContain("Add terminology alias");
      if (
        productTypeSlug === "slider-plate" ||
        productTypeSlug === "slider-insert"
      ) {
        expect(html).not.toContain('aria-label="Length"');
        expect(html).not.toContain('aria-label="Weight"');
      } else {
        expect(html).toContain('aria-label="Length"');
      }
      expect(html).not.toContain('aria-label="Diameter"');
      if (productTypeSlug === "slider") {
        expect(html).toContain("This slider uses inserts");
        expect(html).toContain('aria-label="Magnet layout"');
        expect(html).not.toContain('aria-label="Weight basis"');
        expect(html).not.toContain('aria-label="Click count"');
        expect(html).toContain("Magnet configuration");
        expect(html).toContain("Included plates");
        expect(html).toContain("Add plates");
        expect(html).not.toContain("Included parts");
      } else {
        expect(html).not.toContain("This slider uses inserts");
        expect(html).not.toContain("Included parts");
        if (productTypeSlug === "slider-insert") {
          expect(html).not.toContain("Appearance");
          expect(html).not.toContain("Available insert setups");
        } else {
          expect(html).not.toContain(
            "Plate and insert measurements and weight describe the complete matched set.",
          );
        }
      }
    },
  );

  it("limits inline plate creation to the requested fields", () => {
    const html = renderToStaticMarkup(
      createElement(ProductEditor, {
        options: emptyCatalogOptions,
        productTypeSlug: "slider-plate",
        quickCreate: true,
      }),
    );

    expect(html).toContain('aria-label="Name"');
    expect(html).toContain('aria-label="Maker"');
    expect(html).toContain("Add material option");
    expect(html).toContain("Appearance");
    expect(html).toContain("Description");
    expect(html).not.toContain("Maker terminology");
    expect(html).not.toContain('name="productLinks');
    expect(html).not.toContain('aria-label="Images"');
    expect(html).not.toContain('aria-label="Length"');
  });

  it("shows saved material weights separately from the default weight", () => {
    const product = productFixture(1020, "Weighted spinner", "spinner");
    product.weight = { unit: "g", value: "96" };
    product.materials[0]!.weight = { unit: "g", value: "42" };
    const html = renderToStaticMarkup(
      createElement(ProductEditor, {
        initialProduct: product,
        options: {
          ...emptyCatalogOptions,
          materials: [{ id: 1021, name: "Bronze", slug: "bronze" }],
        },
        productTypeSlug: "spinner",
      }),
    );

    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-label="Weight for Bronze"');
    expect(html).toContain('aria-label="Default weight"');
  });
});

describe("collection edit conditional fields", () => {
  it("shows ownership history, effective dates, reasons, and recorded context", () => {
    const product = productFixture(1006, "Test product", "slider");
    const item = {
      ...collectionFixture(30, product, 1007),
      ownershipPeriods: [
        {
          effectiveEndDate: "2025-06-01",
          effectiveStartDate: "2025-01-15",
          endedRecordedAt: new Date("2025-06-02T12:00:00Z"),
          entryReason: "purchase" as const,
          exitReason: "sale" as const,
          id: 5000,
          startDateImputed: false,
          startedRecordedAt: new Date("2025-01-16T12:00:00Z"),
          updatedAt: new Date("2025-06-02T12:00:00Z"),
        },
        {
          effectiveEndDate: null,
          effectiveStartDate: "2025-09-10",
          endedRecordedAt: null,
          entryReason: "trade" as const,
          exitReason: null,
          id: 5001,
          startDateImputed: false,
          startedRecordedAt: new Date("2025-09-11T12:00:00Z"),
          updatedAt: new Date("2025-09-11T12:00:00Z"),
        },
      ],
    };
    const html = renderToStaticMarkup(
      createElement(CollectionEditPage, {
        buttonProducts: [],
        collections: [],
        item,
        options: emptyCatalogOptions,
        ownedButtons: [],
        product,
      }),
    );

    expect(html).toContain("Ownership history");
    expect(html).toContain("2025-09-10");
    expect(html).toContain('aria-label="Ownership history"');
    expect(html).toContain("Acquisition date");
    expect(html).toContain("Acquisition reason");
    expect(html).toContain("Acquisition recorded Sep 11, 2025");
  });

  it.each(["spinner", "spinner-button"] as const)(
    "renders the bearing override correctly for %s items",
    (productTypeSlug) => {
      const product = productFixture(1006, "Test product", productTypeSlug);
      const item = collectionFixture(30, product, 1007);
      item.images = [
        {
          contentType: "image/webp",
          createdAt: new Date(0),
          deletedAt: null,
          deletedByClerkId: null,
          deletedByRole: null,
          fileName: `${"long-name-".repeat(20)}.webp`,
          id: 1008,
          objectPath: "collections/1000/long-name.webp",
          position: 0,
          size: 1024,
          url: "https://cdn.test/long-name.webp",
        },
      ];
      const html = renderToStaticMarkup(
        createElement(CollectionEditPage, {
          buttonProducts: [],
          collections: [],
          item,
          options: emptyCatalogOptions,
          ownedButtons: [],
          product,
        }),
      );

      if (productTypeSlug === "spinner") {
        expect(html).toContain('aria-label="Bearing"');
      } else {
        expect(html).not.toContain('aria-label="Bearing"');
      }
      expect(html).toContain("max-w-6xl");
      expect(html).toContain(">Item details</legend>");
      expect(html).not.toContain("lg:grid-cols-2");
      expect(html).not.toContain("lg:col-span-2");
      expect(html.indexOf('id="collection-edit-images"')).toBeLessThan(
        html.indexOf("Ownership history"),
      );
      expect(html).toContain(">Cancel</button>");
      expect(html).toContain("flex min-w-0 items-center");
      expect(html).toContain("min-w-0 flex-1 truncate");
      expect(html).toContain("0 / 5,000 characters");
    },
  );
});

describe("collection add form", () => {
  it.each([undefined, 9999])(
    "retains product selection without a valid preselected product (%s)",
    (initialProductId) => {
      const html = renderToStaticMarkup(
        createElement(CollectionAddPage, {
          collections: [],
          defaultCollectionName: null,
          initialProductId,
          options: emptyCatalogOptions,
          products: [],
        }),
      );
      expect(html).toContain('aria-label="Product type"');
      expect(html).toMatch(/<details[^>]* open=""/u);
      expect(html).not.toContain('aria-label="Display name"');
      expect(html).not.toContain('type="search"');
      expect(html).not.toContain("Previous page");
      expect(html).not.toContain("Next page");
      expect(html).not.toContain("Page 1 of 1");
      expect(html).not.toContain("Ownership history");
    },
  );

  it("renders localized collection copy and a disabled primary action", () => {
    const product = {
      ...productFixture(1003, "Zoom Zoom", "spinner"),
      description: "Catalog description must remain uncopied",
    };
    const html = renderToStaticMarkup(
      createElement(CollectionAddPage, {
        collections: [
          {
            coverImage: null,
            coverImages: [],
            createdAt: new Date(0),
            description: null,
            id: 1000,
            isAdminPrivate: false,
            isPrivate: false,
            itemCount: 0,
            name: "Test collection",
            ownerUserId: 1,
            updatedAt: new Date(0),
          },
        ],
        defaultCollectionName: null,
        initialProductId: product.id,
        options: {
          ...emptyCatalogOptions,
          productTypes: [
            {
              id: 1,
              ...productTypeImage,
              isPartOrAccessory: false,
              name: "Spinner",
              slug: "spinner",
            },
          ],
        },
        products: [product],
      }),
    );

    expect(html).not.toContain("Something went wrong");
    expect(html).toContain('aria-label="Product type"');
    expect(html).toContain(">Zoom Zoom</span>");
    expect(html).toMatch(/<details[^>]*>/u);
    expect(html).not.toMatch(/<details[^>]* open=/u);
    expect(html).toContain("Selected product: Zoom Zoom · spinner");
    expect(html).toContain('aria-label="Close: Bronze"');
    expect(html).toContain('aria-label="Close: Polished"');
    expect(html).toContain(">Collection<");
    expect(html).toContain(">Add new collection<");
    expect(html).toContain(">Add to collection<");
    expect(html).toContain("disabled");
    expect(html).toContain(
      'id="collection-item-description-label">Description',
    );
    expect(html).toContain("0 / 5,000 characters");
    expect(html).not.toContain("Catalog description must remain uncopied");
    expect(html).not.toContain('maxlength="5000"');
    expect(html).toContain('aria-label="Bearing"');
    expect(html).toContain("border-input bg-background");
    expect(html).toContain("focus-visible:ring-ring");
  });

  it.each([
    { finishCount: 0, materialCount: 0 },
    { finishCount: 1, materialCount: 0 },
    { finishCount: 2, materialCount: 0 },
    { finishCount: 0, materialCount: 1 },
    { finishCount: 1, materialCount: 1 },
    { finishCount: 2, materialCount: 1 },
    { finishCount: 0, materialCount: 2 },
    { finishCount: 1, materialCount: 2 },
    { finishCount: 2, materialCount: 2 },
  ])(
    "defaults only sole choices for $materialCount materials and $finishCount finishes",
    ({ finishCount, materialCount }) => {
      const base = productFixture(1010, "Default choices", "spinner");
      const product = {
        ...base,
        finishOptions: [
          ...base.finishOptions,
          {
            colorEffect: null,
            colors: [],
            finishes: [{ id: 1014, name: "Blasted", slug: "blasted" }],
            id: 1015,
            pattern: null,
          },
        ].slice(0, finishCount),
        materials: [
          ...base.materials,
          {
            assignmentId: 1016,
            weight: null,
            materials: [
              {
                id: 1016,
                name: "Steel",
                slug: "steel",
                specific: null,
              },
            ],
          },
        ].slice(0, materialCount),
      };
      const html = renderToStaticMarkup(
        createElement(CollectionAddPage, {
          collections: [],
          defaultCollectionName: null,
          initialProductId: product.id,
          options: emptyCatalogOptions,
          products: [product],
        }),
      );

      expect(html.includes('aria-label="Close: Bronze"')).toBe(
        materialCount === 1,
      );
      expect(html.includes('aria-label="Close: Polished"')).toBe(
        finishCount === 1,
      );
    },
  );

  it("does not offer a bearing override for a button", () => {
    const product = productFixture(1004, "Button", "spinner-button");
    const html = renderToStaticMarkup(
      createElement(CollectionAddPage, {
        collections: [],
        defaultCollectionName: "Tester's Collection",
        initialProductId: product.id,
        options: {
          ...emptyCatalogOptions,
          productTypes: [
            {
              id: 2,
              ...productTypeImage,
              isPartOrAccessory: true,
              name: "Spinner button",
              slug: "spinner-button",
            },
          ],
        },
        products: [product],
      }),
    );

    expect(html).toContain(
      'id="collection-item-description-label">Description',
    );
    expect(html).not.toContain('aria-label="Bearing"');
  });

  it.each(["slider", "slider-plate", "slider-insert"] as const)(
    "offers standalone %s collection items without spinner-only controls",
    (productTypeSlug) => {
      const product = productFixture(1100, "Slider product", productTypeSlug);
      const html = renderToStaticMarkup(
        createElement(CollectionAddPage, {
          collections: [],
          defaultCollectionName: "Tester's Collection",
          initialProductId: product.id,
          options: {
            ...emptyCatalogOptions,
            productTypes: [
              {
                id: product.productTypeId,
                ...productTypeImage,
                isPartOrAccessory: productTypeSlug !== "slider",
                name: product.productTypeName,
                slug: productTypeSlug,
              },
            ],
          },
          products: [product],
        }),
      );

      expect(html).toContain("Slider product");
      expect(html).not.toContain("Unsupported product type");
      expect(html).not.toContain('aria-label="Bearing"');
      expect(html).not.toContain('aria-label="Button"');
    },
  );

  it("presents included slider components as explicit suggestions only", () => {
    const product = {
      ...productFixture(1200, "Suggested slider", "slider"),
      includedPlate: {
        id: 1201,
        name: "Suggested plate",
        productTypeSlug: "slider-plate" as const,
        slug: "suggested-plate",
      },
      includedInsert: {
        id: 1202,
        name: "Suggested insert",
        productTypeSlug: "slider-insert" as const,
        slug: "suggested-insert",
      },
      usesInserts: true,
    };
    const html = renderToStaticMarkup(
      createElement(CollectionAddPage, {
        collections: [],
        defaultCollectionName: "Tester's Collection",
        initialProductId: product.id,
        options: {
          ...emptyCatalogOptions,
          productTypes: [
            {
              id: product.productTypeId,
              ...productTypeImage,
              isPartOrAccessory: false,
              name: product.productTypeName,
              slug: "slider",
            },
          ],
        },
        products: [product],
      }),
    );

    expect(html).toContain(
      "Included parts describe what is sold with this product. They do not create collection items.",
    );
    expect(html).toContain("Suggested plate");
    expect(html).toContain("Suggested insert");
  });
});

describe("Pens catalog administration", () => {
  it("renders grouped compatible Pen-part selection", () => {
    const tip = productFixture(2001, "Fine Tip", "pen-tip");
    const pen = {
      ...productFixture(2000, "Test Pen", "pen"),
      compatibleParts: [
        {
          id: tip.id,
          name: tip.name,
          productTypeName: tip.productTypeName,
          productTypeSlug: tip.productTypeSlug,
          slug: tip.slug,
        },
      ],
    };
    const html = renderToStaticMarkup(
      createElement(ProductEditor, {
        initialProduct: pen,
        options: {
          ...emptyCatalogOptions,
          relationshipProducts: [tip],
        },
        productTypeSlug: "pen",
      }),
    );

    expect(html).toContain("Compatible parts");
    expect(html).toContain("Pen tips");
    expect(html).toContain("Fine Tip");
    expect(html).toContain("Add pen tip");
  });

  it("renders typed product fields and structured admin actions", () => {
    const refill = {
      ...productFixture(2000, "Precise V5", "refill"),
      aliases: ["Pilot Precise V5 RT"],
      canAdminister: true,
      materials: [],
      refillModel: "BXS-V5RT",
    };
    const options = {
      ...emptyCatalogOptions,
      pensAdminOptions: {
        compatibilityAssertions: [],
        compatibilityGroupConcepts: [],
        compatibilityGroups: [],
        compatibilityMemberships: [],
        inkColors: [{ id: 1000, name: "Blue", slug: "blue" }],
        offerings: [],
        tipStyles: [{ id: 1003, name: "Needle", slug: "needle" }],
      },
      relationshipProducts: [refill],
    };
    const productHtml = renderToStaticMarkup(
      createElement(ProductEditor, {
        initialProduct: refill,
        options,
        productTypeSlug: "refill",
      }),
    );
    const adminHtml = renderToStaticMarkup(
      createElement(PensAdminEditor, { options, product: refill }),
    );

    expect(productHtml).toContain("BXS-V5RT");
    expect(productHtml).toContain("Pilot Precise V5 RT");
    expect(productHtml).not.toContain("web.catalog.field.materials");
    expect(adminHtml).toContain("refill-offering");
    expect(adminHtml).not.toContain("compatibility-assertion");
    expect(adminHtml).not.toContain("compatibility-assertion-remove");
    expect(adminHtml).toContain("compatibility-membership-remove");
    expect(adminHtml).toContain("Needle");
    expect(adminHtml).toContain("Blue");
  });

  it("edits Pen-wide refill groups and individual refills", () => {
    const refill = productFixture(2000, "Precise V5", "refill");
    const pen = {
      ...productFixture(2001, "Test Pen", "pen"),
      refillCompatibility: [
        { targetGroupId: 1000, targetRefillProductId: null },
        { targetGroupId: null, targetRefillProductId: refill.id },
      ],
    };
    const html = renderToStaticMarkup(
      createElement(ProductEditor, {
        initialProduct: pen,
        options: {
          ...emptyCatalogOptions,
          refillCompatibilityGroups: [
            { id: 1000, name: "Parker G2", slug: "parker-g2" },
          ],
          relationshipProducts: [refill],
        },
        productTypeSlug: "pen",
      }),
    );

    expect(html).toContain("Parker G2");
    expect(html).toContain("Precise V5");
    expect(html).toContain("Refill group: Parker G2");
    expect(html).not.toContain("Individual refill: Precise V5");
  });
});

describe("product type creation context", () => {
  const options = {
    ...emptyCatalogOptions,
    productTypes: [
      {
        id: 1,
        name: "Pen mechanism",
        slug: "pen-mechanism",
        ...productTypeImage,
        isPartOrAccessory: true,
      },
    ],
  };
  it("preselects an available type without requiring a product result", () => {
    const html = renderToStaticMarkup(
      <ProductFormPage
        options={options}
        initialProductTypeSlug="pen-mechanism"
      />,
    );
    expect(html).toContain('value="Pen mechanism"');
    expect(html).toContain("Add pen mechanism");
  });
  it.each([undefined, "invalid", "spinner"])(
    "keeps unavailable %s context unselected",
    (initialProductTypeSlug) => {
      const html = renderToStaticMarkup(
        <ProductFormPage
          options={options}
          initialProductTypeSlug={initialProductTypeSlug}
        />,
      );
      expect(html).not.toContain("<form");
    },
  );
  it.each([
    ["pen", "Add pen"],
    ["pen-actuator", "Add pen actuator"],
    ["pen-clip", "Add pen clip"],
    ["pen-mechanism", "Add pen mechanism"],
    ["pen-tip", "Add pen tip"],
    ["pen-top-cap", "Add pen top cap"],
    ["refill", "Add refill"],
    ["slider", "Add slider"],
    ["slider-insert", "Add slider insert"],
    ["slider-plate", "Add slider plate"],
    ["spinner", "Add spinner"],
    ["spinner-button", "Add spinner button"],
  ] as const)(
    "names %s creation, including embedded creation",
    (productTypeSlug, label) => {
      const html = renderToStaticMarkup(
        <ProductEditor
          options={options}
          productTypeSlug={productTypeSlug}
          onCreated={() => {}}
        />,
      );
      expect(html).toContain(label);
      expect(html).not.toContain(">Add product</button>");
    },
  );
});

describe("product alias placement", () => {
  it("keeps optional alternate names immediately after the slug", () => {
    const html = renderToStaticMarkup(
      <ProductEditor
        initialProduct={{
          ...productFixture(1000, "Spinner", "spinner"),
          aliases: ["Pocket Writer"],
        }}
        options={emptyCatalogOptions}
        productTypeSlug="spinner"
      />,
    );
    const aliases = html.indexOf(">Aliases</h2>");
    expect(aliases).toBeGreaterThan(html.indexOf('aria-label="Slug"'));
    expect(aliases).toBeLessThan(html.indexOf(">Maker<"));
    expect(html).toContain(
      "Other names for this product that help people find it in search.",
    );
  });
});

describe("fountain-pen and nib model forms", () => {
  it.each([fountainPenFixture, bockNibFixture])(
    "keeps $productTypeSlug create and edit actions distinct",
    (product) => {
      const create = renderToStaticMarkup(
        <ProductEditor
          options={fountainCatalogOptions}
          productTypeSlug={product.productTypeSlug}
        />,
      );
      const edit = renderToStaticMarkup(
        <ProductEditor
          options={fountainCatalogOptions}
          productTypeSlug={product.productTypeSlug}
          initialProduct={product}
        />,
      );
      expect(create).toContain(
        product.productTypeSlug === "nib"
          ? ">Create nib</button>"
          : ">Create fountain pen</button>",
      );
      expect(edit).toContain(">Save changes</button>");
      for (const html of [create, edit]) {
        expect(html).toMatch(
          /<input(?=[^>]*aria-label="Slug")(?=[^>]*disabled="")[^>]*>/,
        );
        expect(html).toContain("lg:grid-cols-2");
        expect(html).toContain("5,000 characters");
        expect(html).toContain('id="product-images"');
        expect(html).toContain("Add material option");
        expect(html).toContain("Add finish option");
        expect(html).not.toContain("Alternative product name");
        expect(html).not.toContain("<select");
      }
    },
  );
});
