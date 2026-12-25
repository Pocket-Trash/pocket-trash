import type { CatalogProduct } from "@package/services";
import { fountainPenSchema, nibSchema } from "@package/services/fountain-pens";
import type { CatalogOptions } from "@/lib/catalog-api";
import { productFixture } from "./catalog-test-fixtures";

/** One fixed base material reused by the model fixtures and canonical lookups. */
const modelMaterials: CatalogProduct["materials"] = [
  {
    assignmentId: 1001,
    weight: null,
    materials: [
      { id: 1001, name: "Titanium", slug: "titanium", specific: null },
    ],
  },
];

/** Fixed-material Bock nib with widths independent of the size code. */
export const bockNibFixture: CatalogProduct = {
  ...productFixture(1010, "Bock 250 Titanium", "nib"),
  slug: "bock-250-titanium",
  materials: modelMaterials,
  nib: nibSchema.parse({
    manufacturerSizeCode: "250",
    mountIds: [10],
    widthIds: [20, 21],
    platingStyles: ["unplated", "full", "two-tone"],
    platingMetalIds: [30],
  }),
};
/** JoWo-compatible product retaining its actual FPR maker identity. */
export const jowoNibFixture: CatalogProduct = {
  ...bockNibFixture,
  id: 1011,
  name: "FPR #6 JoWo-compatible Steel",
  slug: "fpr-6-jowo-compatible-steel",
  nib: nibSchema.parse({
    manufacturerSizeCode: "#6",
    mountIds: [11],
    widthIds: [20, 21],
  }),
};
/** Pen fixture combines unknown capabilities with one included-nib and one bare section. */
export const fountainPenFixture: CatalogProduct = {
  ...productFixture(1000, "OG3", "fountain-pen"),
  materials: modelMaterials,
  fountainPen: fountainPenSchema.parse({
    fillingMechanismIds: [1],
    connectorFamilyId: 3,
    cartridgeConverterLength: "short-and-long",
    compatibleNibProductIds: [1010, 1011],
    defaultNibProductId: 1011,
    sectionOptions: [
      {
        id: 40,
        name: "Spiral section",
        mountId: 11,
        defaultNibProductId: 1011,
        compatibleNibProductIds: [1011],
      },
      {
        id: 41,
        name: "Bock section",
        mountId: 10,
        compatibleNibProductIds: [1010],
      },
    ],
    finialOptions: [{ id: 50, name: "Rounded" }],
  }),
};
/** Canonical choices shared by model stories and consumer tests. */
export const fountainCatalogOptions: CatalogOptions = {
  colorEffects: [],
  colors: [],
  finishes: [{ id: 1002, slug: "polished", name: "Polished" }],
  makers: [
    {
      id: 1,
      name: "Maker",
      slug: "maker",
      rootUrl: null,
      phone: null,
      description: null,
      images: [],
      links: [],
      logo: { dark: null, light: null },
      location: null,
    },
  ],
  materials: [{ id: 1001, name: "Titanium", slug: "titanium" }],
  mechanisms: [],
  patterns: [],
  productTypes: [
    {
      id: 1,
      name: "Fountain pen",
      slug: "fountain-pen",
      isPartOrAccessory: false,
      imageAlt: "",
      imageUrl: "",
    },
    {
      id: 2,
      name: "Nib",
      slug: "nib",
      isPartOrAccessory: true,
      imageAlt: "",
      imageUrl: "",
    },
  ],
  spinnerButtons: [],
  relationshipProducts: [bockNibFixture, jowoNibFixture],
  fountainPenOptions: {
    fillingMechanisms: [
      {
        id: 1,
        slug: "cartridge-converter",
        name: "Cartridge/converter",
        description: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
      },
      {
        id: 2,
        slug: "screw-piston",
        name: "Screw piston",
        description: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
      },
    ],
    connectorFamilies: [
      {
        id: 3,
        slug: "international",
        name: "International",
        description: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
      },
    ],
    converters: [],
    concepts: (
      [
        [
          61,
          "fountain-pen-cap-closure",
          "capless",
          "web.fountainPen.options.capClosure.capless",
          "Capless",
        ],
        [
          62,
          "fountain-pen-nib-deployment",
          "push-button",
          "web.fountainPen.options.deployment.pushButton",
          "Push-button",
        ],
        [
          63,
          "fountain-pen-nib-construction",
          "hooded",
          "web.fountainPen.options.construction.hooded",
          "Hooded",
        ],
        [
          64,
          "fountain-pen-body-silhouette",
          "cylindrical",
          "web.fountainPen.options.silhouette.cylindrical",
          "Cylindrical",
        ],
        [
          65,
          "fountain-pen-cross-section",
          "round",
          "web.fountainPen.options.crossSection.round",
          "Round",
        ],
        [
          66,
          "fountain-pen-form-factor",
          "standard",
          "web.fountainPen.options.formFactor.standard",
          "Standard",
        ],
        [67, "nib-size-family", "6", "catalog.nibSizeFamily.6", "#6"],
      ] as const
    ).map(
      ([id, namespace, key, canonicalLabelKey, canonicalLabelFallback]) => ({
        id,
        namespace,
        key,
        canonicalLabelKey,
        canonicalLabelFallback,
        normalizedCanonicalLabel: canonicalLabelFallback.toLowerCase(),
        createdAt: new Date(0),
        updatedAt: new Date(0),
      }),
    ),
    platingStyles: [],
    nibMounts: [
      {
        id: 10,
        slug: "bock-250",
        name: "Bock 250 housing",
        description: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
      },
      {
        id: 11,
        slug: "jowo-6",
        name: "JoWo #6 housing",
        description: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
      },
    ],
    nibWidths: [
      {
        id: 20,
        slug: "f",
        name: "F",
        description: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
      },
      {
        id: 21,
        slug: "m",
        name: "M",
        description: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
      },
    ],
    platingMetals: [
      {
        id: 30,
        slug: "rhodium",
        name: "Rhodium",
        description: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
      },
    ],
  },
};
