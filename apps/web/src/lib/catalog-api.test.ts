import { describe, expect, it } from "vitest";
import {
  collectionDeletionSchema,
  collectionEditSchema,
  collectionItemApprovalSchema,
  collectionItemDeletionSchema,
  collectionProductTypeIsSupported,
  collectionWriteSchema,
  pensAdminWriteSchema,
  productAliasesSchema,
  productApprovalSchema,
  productDeletionSchema,
  productFormSchema,
  redactPublicCatalogProduct,
  redactPublicCollectionOwner,
  toCollectionItemUpdate,
} from "./catalog-api";

describe("fountain-pen and nib catalog contracts", () => {
  it("accepts unknown capabilities without evidence fields", () => {
    const parsed = productFormSchema.parse({
      ...base,
      name: "OG1",
      productTypeSlug: "fountain-pen",
      fountainPen: {
        postable: null,
        ownerReplaceableNib: true,
        hasClip: false,
      },
    });
    expect(parsed.fountainPen).toMatchObject({
      postable: null,
      ownerReplaceableNib: true,
      hasClip: false,
    });
  });
  it("requires a material-specific nib specification and rejects unrelated subtype data", () => {
    const input = { ...base, name: "Bock 250 Steel", productTypeSlug: "nib" };
    expect(productFormSchema.safeParse(input).success).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...input,
        nib: { manufacturerSizeCode: "250" },
      }).success,
    ).toBe(true);
    expect(
      productFormSchema.safeParse({
        ...input,
        nib: { manufacturerSizeCode: "250" },
        fountainPen: {},
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...input,
        nib: { manufacturerSizeCode: "250" },
        materialAssignments: [
          ...base.materialAssignments,
          ...base.materialAssignments,
        ],
      }).success,
    ).toBe(false);
  });
  it("rejects retired acceptance and ink-shutoff fields", () => {
    for (const field of [
      "acceptsConverters",
      "acceptsCartridges",
      "hasInkShutoff",
      "compatibleConverterIds",
    ]) {
      expect(
        productFormSchema.safeParse({
          ...base,
          productTypeSlug: "fountain-pen",
          fountainPen: { [field]: true },
        }).success,
      ).toBe(false);
    }
  });
});

describe("public catalog products", () => {
  it("removes the contributor Clerk identifier", () => {
    const product = redactPublicCatalogProduct({
      id: 1000,
      ownerClerkId: "user_secret",
    });

    expect(product).toEqual({ id: 1000 });
    expect(JSON.stringify(product)).not.toContain("user_secret");
  });
});

describe("public collection attribution", () => {
  it("removes internal identity and masks private attribution", () => {
    const item = redactPublicCollectionOwner({
      ownerClerkId: "user_secret",
      ownerImageUrl: "https://example.com/private.png",
      ownerIsProfilePublic: false,
      ownerUsername: "private-user",
      productId: 1000,
    });

    expect(item).toEqual({
      ownerImageUrl: null,
      ownerIsProfilePublic: false,
      ownerUsername: null,
      productId: 1000,
    });
    expect(JSON.stringify(item)).not.toContain("user_secret");
  });
});

describe("collection product types", () => {
  it.each([
    "spinner",
    "spinner-button",
    "slider",
    "slider-plate",
    "slider-insert",
  ])("supports standalone %s items", (productType) => {
    expect(collectionProductTypeIsSupported(productType)).toBe(true);
  });
});

/**
 * Baseline product-form fields combined with finish options by schema tests.
 */
const base = {
  bearing: "",
  buttonDiameter: null,
  compatibleButtonId: null,
  description: "",
  diameter: null,
  finishOptions: [],
  length: null,
  makerId: 1000,
  productLinks: [],
  magnetLayout: null,
  materialAssignments: [
    {
      weight: null,
      materials: [{ materialId: 1000, materialSpecificId: null }],
    },
  ],
  name: "Spinner",
  productId: null,
  productTypeSlug: "spinner" as const,
  spinDiameter: null,
  thickness: null,
  thicknessWithButton: null,
  weight: null,
  width: null,
  includedInsertProductId: null,
  includedPlateProductId: null,
  usesInserts: null,
};

/**
 * Valid finish-option fixtures reused by schema tests.
 */
const validFinishOptions = [
  {
    colorEffectId: null,
    colorEffectSlug: null,
    colorIds: [],
    finishIds: [1000],
    patternId: null,
  },
];

describe("product material weights", () => {
  it("accepts positive weights and normalizes blank weights", () => {
    expect(
      productFormSchema.parse({
        ...base,
        materialAssignments: [
          {
            materials: [{ materialId: 1000, materialSpecificId: null }],
            weight: { unit: "oz", value: "" },
          },
        ],
      }).materialAssignments[0]?.weight,
    ).toBeNull();
    expect(
      productFormSchema.safeParse({
        ...base,
        materialAssignments: [
          {
            materials: [{ materialId: 1000, materialSpecificId: null }],
            weight: { unit: "g", value: "12.5" },
          },
        ],
      }).success,
    ).toBe(true);
  });

  it.each(["0", "-1"])("rejects a %s material weight", (value) => {
    expect(
      productFormSchema.safeParse({
        ...base,
        materialAssignments: [
          {
            materials: [{ materialId: 1000, materialSpecificId: null }],
            weight: { unit: "g", value },
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects material weights for unsupported product types", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        materialAssignments: [
          {
            materials: [{ materialId: 1000, materialSpecificId: null }],
            weight: { unit: "g", value: "12.5" },
          },
        ],
        productTypeSlug: "slider-plate",
      }).success,
    ).toBe(false);
  });
});

describe("collection-item approval decisions", () => {
  it("requires an item, a supported action, and a bounded nonblank reason", () => {
    const decision = {
      action: "approve",
      collectionItemId: 1000,
      reason: " Ready ",
    };
    expect(collectionItemApprovalSchema.parse(decision)).toEqual({
      ...decision,
      reason: "Ready",
    });
    for (const invalid of [
      { ...decision, reason: " " },
      { ...decision, reason: "x".repeat(1001) },
      { ...decision, action: "delete" },
      { ...decision, collectionItemId: 0 },
      { ...decision, collectionItemId: undefined, productId: 1000 },
    ]) {
      expect(collectionItemApprovalSchema.safeParse(invalid).success).toBe(
        false,
      );
    }
    expect(
      collectionItemApprovalSchema.parse({ ...decision, action: "reject" })
        .action,
    ).toBe("reject");
    expect(
      collectionItemApprovalSchema.parse({ ...decision, action: "reverse" })
        .action,
    ).toBe("reverse");
  });
});

describe("product deletion", () => {
  it("requires explicit confirmation and validates identifiers and bounded reasons", () => {
    const deletion = {
      confirmed: true,
      productId: 1000,
      reason: " Owner requested help ",
    };
    expect(productDeletionSchema.parse(deletion)).toEqual({
      ...deletion,
      reason: "Owner requested help",
    });
    for (const invalid of [
      { ...deletion, confirmed: false },
      { ...deletion, confirmed: undefined },
      { ...deletion, productId: 0 },
      { ...deletion, productId: "1000" },
      { ...deletion, reason: "x".repeat(1001) },
    ])
      expect(productDeletionSchema.safeParse(invalid).success).toBe(false);
  });
});

describe("product appearance options", () => {
  it("accepts no options and pattern-only options but rejects an empty option", () => {
    expect(
      productFormSchema.safeParse({ ...base, finishOptions: [] }).success,
    ).toBe(true);
    expect(
      productFormSchema.safeParse({
        ...base,
        finishOptions: [
          {
            colorEffectId: null,
            colorEffectSlug: null,
            colorIds: [],
            finishIds: [],
            patternId: 1000,
          },
        ],
      }).success,
    ).toBe(true);
    expect(
      productFormSchema.safeParse({
        ...base,
        finishOptions: [
          {
            colorEffectId: null,
            colorEffectSlug: null,
            colorIds: [],
            finishIds: [],
            patternId: null,
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("requires colors for an effect and two colors for a fade", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        finishOptions: [
          {
            colorEffectId: 1001,
            colorEffectSlug: "fade",
            colorIds: [],
            finishIds: [1000],
            patternId: null,
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        finishOptions: [
          {
            colorEffectId: 1001,
            colorEffectSlug: "fade",
            colorIds: [1000],
            finishIds: [1000],
            patternId: null,
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        finishOptions: [
          {
            colorEffectId: 1000,
            colorEffectSlug: "solid",
            colorIds: [1000, 1001],
            finishIds: [1000],
            patternId: null,
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects duplicate components and duplicate options", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        materialAssignments: [
          {
            weight: null,
            materials: [
              { materialId: 1000, materialSpecificId: null },
              { materialId: 1000, materialSpecificId: null },
            ],
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        materialAssignments: [
          {
            weight: null,
            materials: [
              { materialId: 1000, materialSpecificId: null },
              { materialId: 2000, materialSpecificId: null },
            ],
          },
          {
            weight: null,
            materials: [
              { materialId: 2000, materialSpecificId: null },
              { materialId: 1000, materialSpecificId: null },
            ],
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        finishOptions: [
          {
            colorEffectId: null,
            colorEffectSlug: null,
            colorIds: [],
            finishIds: [1000, 1000],
            patternId: null,
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        finishOptions: [
          {
            colorEffectId: null,
            colorEffectSlug: null,
            colorIds: [],
            finishIds: [1000],
            patternId: null,
          },
          {
            colorEffectId: null,
            colorEffectSlug: null,
            colorIds: [],
            finishIds: [1000],
            patternId: null,
          },
        ],
      }).success,
    ).toBe(false);
  });
});

describe("Pens catalog product validation", () => {
  it("accepts typed Pens products and refills", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        aliases: ["Precise V5 RT"],
        materialAssignments: [],
        productTypeSlug: "refill",
        refillModel: "PV5RRBLK",
      }).success,
    ).toBe(true);
    expect(
      productFormSchema.safeParse({
        ...base,
        productTypeSlug: "pen",
        refillCompatibility: [
          { targetGroupId: 1001, targetRefillProductId: null },
          { targetGroupId: null, targetRefillProductId: 1002 },
        ],
      }).success,
    ).toBe(true);
    expect(
      productFormSchema.safeParse({
        ...base,
        mechanismId: 1000,
        productTypeSlug: "pen-mechanism",
      }).success,
    ).toBe(true);
  });

  it("rejects duplicate aliases, misplaced subtype fields, and legacy specs", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        aliases: ["Precise V5", " precise  v5 "],
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        mechanismId: 1000,
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        productTypeSlug: "pen",
        refillCompatibility: [
          { targetGroupId: 1001, targetRefillProductId: null },
          { targetGroupId: 1001, targetRefillProductId: null },
        ],
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        productTypeSlug: "pen",
        weight: { unit: "g", value: "20" },
      }).success,
    ).toBe(false);
  });
});

describe("Pens admin validation", () => {
  it("keeps group membership administration separate from Pen products", () => {
    expect(
      pensAdminWriteSchema.safeParse({
        kind: "compatibility-membership-remove",
        membershipId: 1005,
        refillProductId: 1001,
      }).success,
    ).toBe(true);
    expect(
      pensAdminWriteSchema.safeParse({
        kind: "compatibility-assertion",
        penProductId: 1000,
        targetRefillProductId: 1001,
      }).success,
    ).toBe(false);
  });
});

describe("product source details", () => {
  it("accepts complete unique Pen-part roles and keeps the primary role", () => {
    const clip = {
      ...base,
      productTypeSlug: "pen-clip",
      penPartRoles: ["clip", "actuator"],
    };
    expect(productFormSchema.safeParse(clip).success).toBe(true);
    expect(
      productFormSchema.safeParse({ ...clip, penPartRoles: ["clip", "clip"] })
        .success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({ ...clip, penPartRoles: ["actuator"] })
        .success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...clip,
        penPartRoles: ["clip", "unknown"],
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({ ...base, penPartRoles: ["clip"] }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({ ...clip, penPartRoles: undefined }).success,
    ).toBe(true);
  });

  it("accepts unique compatible parts only for Pens", () => {
    const pen = {
      ...base,
      compatiblePartProductIds: [1001, 1002],
      productTypeSlug: "pen" as const,
    };
    expect(productFormSchema.safeParse(pen).success).toBe(true);
    expect(
      productFormSchema.safeParse({
        ...pen,
        compatiblePartProductIds: [1001, 1001],
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        compatiblePartProductIds: [1001],
      }).success,
    ).toBe(false);
  });

  it("normalizes ordered product links and optional text", () => {
    const result = productFormSchema.parse({
      ...base,
      bearing: "  R188  ",
      description: "  **Fast**  ",
      finishOptions: validFinishOptions,
      productLinks: [
        " https://maker.example/products/spinner/ ",
        "",
        "https://shop.example/products/spinner",
      ],
      spinDiameter: { unit: "mm", value: "52" },
    });

    expect(result).toEqual(
      expect.objectContaining({
        bearing: "R188",
        description: "  **Fast**  ",
        productLinks: [
          "https://maker.example/products/spinner",
          "https://shop.example/products/spinner",
        ],
        spinDiameter: { unit: "mm", value: "52" },
      }),
    );
  });

  it("rejects legacy flat and malformed measurement payloads", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        finishOptions: validFinishOptions,
        spinDiameterMm: "52",
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        finishOptions: validFinishOptions,
        spinDiameter: { legacyUnit: "mm", unit: "mm", value: "52" },
      }).success,
    ).toBe(false);
  });

  it("enforces description and bearing limits", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        description: "x".repeat(5000),
        finishOptions: validFinishOptions,
      }).success,
    ).toBe(true);
    expect(
      productFormSchema.safeParse({
        ...base,
        description: "x".repeat(5001),
        finishOptions: validFinishOptions,
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        bearing: "x".repeat(201),
        finishOptions: validFinishOptions,
      }).success,
    ).toBe(false);
  });

  it.each(["javascript:alert(1)", "ftp://maker.example/spinner"])(
    "rejects the non-web product URL %s",
    (productLink) => {
      expect(
        productFormSchema.safeParse({
          ...base,
          finishOptions: validFinishOptions,
          productLinks: [productLink],
        }).success,
      ).toBe(false);
    },
  );

  it("rejects duplicate normalized product links", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        finishOptions: validFinishOptions,
        productLinks: [
          "https://maker.example/spinner/",
          "https://maker.example/spinner",
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects spinner-only details for buttons", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        bearing: "R188",
        finishOptions: validFinishOptions,
        productTypeSlug: "spinner-button",
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        finishOptions: validFinishOptions,
        productTypeSlug: "spinner-button",
        spinDiameter: { unit: "mm", value: "22" },
      }).success,
    ).toBe(false);
  });
});

describe("slider catalog product validation", () => {
  it.each(["slider", "slider-plate", "slider-insert"] as const)(
    "accepts the %s product type",
    (productTypeSlug) => {
      expect(
        productFormSchema.safeParse({
          ...base,
          magnetLayout:
            productTypeSlug === "slider" || productTypeSlug === "slider-insert"
              ? "2x4"
              : null,
          usesInserts: productTypeSlug === "slider" ? false : null,
          productTypeSlug,
        }).success,
      ).toBe(true);
    },
  );

  it("requires an explicit insert choice and rejects retired weight basis", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        productTypeSlug: "slider",
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        magnetLayout: "2x4",
        usesInserts: true,
        productTypeSlug: "slider",
        weight: { unit: "g", value: "120" },
      }).success,
    ).toBe(true);
    expect(
      productFormSchema.safeParse({
        ...base,
        magnetLayout: "2x4",
        usesInserts: true,
        productTypeSlug: "slider",
        weightBasis: "complete-build",
        weight: { unit: "g", value: "120" },
      }).success,
    ).toBe(false);
  });

  it("accepts one exact included insert only for sliders that use inserts", () => {
    const parsed = productFormSchema.parse({
      ...base,
      includedInsertProductId: 2000,
      productTypeSlug: "slider",
      usesInserts: true,
    });

    expect(parsed.includedInsertProductId).toBe(2000);
    expect(
      productFormSchema.safeParse({
        ...base,
        includedInsertProductId: 2000,
        productTypeSlug: "slider",
        usesInserts: false,
      }).success,
    ).toBe(false);
  });

  it("accepts one included plate only for sliders", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        includedPlateProductId: 2000,
        magnetLayout: "2x4",
        productTypeSlug: "slider",
        usesInserts: false,
      }).success,
    ).toBe(true);
    expect(
      productFormSchema.safeParse({
        ...base,
        includedPlateProductId: 2000,
        productTypeSlug: "slider-plate",
      }).success,
    ).toBe(false);
  });

  it("rejects measurements for slider plates", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        productTypeSlug: "slider-plate",
        weight: { unit: "g", value: "12" },
      }).success,
    ).toBe(false);
  });

  it("requires a supported slider-owned layout unless an exact insert owns it", () => {
    for (const magnetLayout of ["2x2", "2x3", "2x4"] as const) {
      expect(
        productFormSchema.safeParse({
          ...base,
          magnetLayout,
          productTypeSlug: "slider",
          usesInserts: false,
        }).success,
      ).toBe(true);
    }
    expect(
      productFormSchema.safeParse({
        ...base,
        productTypeSlug: "slider",
        usesInserts: false,
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        includedInsertProductId: 2000,
        magnetLayout: "2x4",
        productTypeSlug: "slider",
        usesInserts: true,
      }).success,
    ).toBe(false);
  });

  it("requires exactly one material and no appearance or measurements for inserts", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        magnetLayout: "2x4",
        productTypeSlug: "slider-insert",
      }).success,
    ).toBe(true);
    expect(
      productFormSchema.safeParse({
        ...base,
        magnetLayout: "2x4",
        materialAssignments: [
          {
            weight: null,
            materials: [{ materialId: 1000, materialSpecificId: null }],
          },
          {
            weight: null,
            materials: [{ materialId: 2000, materialSpecificId: null }],
          },
        ],
        productTypeSlug: "slider-insert",
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        finishOptions: validFinishOptions,
        magnetLayout: "2x4",
        productTypeSlug: "slider-insert",
      }).success,
    ).toBe(false);
    expect(
      productFormSchema.safeParse({
        ...base,
        productTypeSlug: "slider-insert",
        weight: { unit: "g", value: "12" },
      }).success,
    ).toBe(false);
  });
});

describe("product approval", () => {
  it("requires a bounded nonblank reason", () => {
    expect(
      productApprovalSchema.parse({
        action: "approve",
        productId: 1000,
        reason: "  Ready  ",
      }),
    ).toEqual({ action: "approve", productId: 1000, reason: "Ready" });
    expect(
      productApprovalSchema.safeParse({
        action: "reject",
        productId: 1000,
        reason: " ",
      }).success,
    ).toBe(false);
    expect(
      productApprovalSchema.safeParse({
        action: "reverse",
        productId: 1000,
        reason: "x".repeat(1001),
      }).success,
    ).toBe(false);
  });
});

describe("collection writes", () => {
  it("requires explicit deletion acknowledgement and bounds staff reasons", () => {
    for (const [schema, ids] of [
      [
        collectionDeletionSchema,
        { collectionId: 1000, destinationCollectionId: null },
      ],
      [collectionItemDeletionSchema, { collectionItemId: 1000 }],
    ] as const) {
      expect(schema.safeParse(ids).success).toBe(false);
      expect(schema.safeParse({ ...ids, confirmed: false }).success).toBe(
        false,
      );
      expect(
        schema.safeParse({ ...ids, confirmed: true, reason: "x".repeat(1001) })
          .success,
      ).toBe(false);
      expect(
        schema.parse({ ...ids, confirmed: true, reason: "  Owner request  " })
          .reason,
      ).toBe("Owner request");
    }
  });
  it("accepts the null description sent by the combined collection flow", () => {
    const result = collectionWriteSchema.safeParse({
      description: null,
      isPrivate: true,
      name: "New collection",
      summary: null,
    });

    expect(result.success).toBe(true);
  });

  it("accepts bounded summaries and descriptions", () => {
    const input = {
      isPrivate: true,
      name: "New collection",
    };

    expect(
      collectionWriteSchema.safeParse({
        ...input,
        description: "d".repeat(5000),
        summary: "s".repeat(200),
      }).success,
    ).toBe(true);
    expect(
      collectionWriteSchema.safeParse({
        ...input,
        description: "d".repeat(5001),
        summary: "short",
      }).success,
    ).toBe(false);
    expect(
      collectionWriteSchema.safeParse({
        ...input,
        description: "short",
        summary: "s".repeat(201),
      }).success,
    ).toBe(false);
  });
});

describe("physical actuation product writes", () => {
  it("rejects duplicate links and retains omission for older writers", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        productTypeSlug: "pen-clip",
        penPartRoles: ["clip", "actuator"],
        actuatedMechanismProductIds: [1010, 1010],
      }).success,
    ).toBe(false);
    const result = productFormSchema.parse({
      ...base,
      productTypeSlug: "pen-mechanism",
      mechanismId: 1000,
      actuatingPartProductIds: [1011],
    });
    expect(result.actuatingPartProductIds).toEqual([1011]);
    expect(result.actuatedMechanismProductIds).toBeUndefined();
  });
});

describe("product alias names", () => {
  it("keeps a complete comma-containing name and trims its outside whitespace", () => {
    expect(
      productAliasesSchema.parse(["  Model 36, special edition  "]),
    ).toEqual(["Model 36, special edition"]);
  });
  it.each(
    [
      [""],
      ["   "],
      ["\u0301"],
      ["x".repeat(81)],
      ["Model 36", "  MODEL   36  "],
      ["Café", "Cafe"],
    ].map((aliases) => ({ aliases })),
  )("rejects invalid or normalized duplicate names $aliases", ({ aliases }) => {
    expect(productAliasesSchema.safeParse(aliases).success).toBe(false);
  });
  it("accepts the existing 80-character limit and an empty optional set", () => {
    expect(productAliasesSchema.parse(["x".repeat(80)])).toEqual([
      "x".repeat(80),
    ]);
    expect(productAliasesSchema.parse([])).toEqual([]);
  });
});

describe("collection item updates", () => {
  it("keeps an omitted finish omitted and passes null through", () => {
    /**
     * Parses and maps one spinner edit with the given finish fields.
     *
     * @param finishes - Finish fields for the item and its installed button.
     * @returns The service input.
     */
    const update = (finishes: object) =>
      toCollectionItemUpdate(
        collectionEditSchema.parse({
          bearing: "",
          collectionItemId: 42,
          description: "",
          displayName: "Spinner",
          installedButton: { collectionItemId: 20, ...finishes },
          ...finishes,
        }),
      );

    const kept = update({});
    expect(kept.customFinish).toBeUndefined();
    expect(kept.finishOptionId).toBeUndefined();
    expect(kept.installedButton?.customFinish).toBeUndefined();
    expect(kept.installedButton?.finishOptionId).toBeUndefined();

    const cleared = update({ customFinish: null, finishOptionId: null });
    expect(cleared).toMatchObject({
      customFinish: null,
      finishOptionId: null,
      installedButton: { customFinish: null, finishOptionId: null },
    });
  });
});
