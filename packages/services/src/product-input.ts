import { z } from "zod";
import type { Actor } from "./authorization.js";
import { slugify } from "./catalog-slug.js";
import {
  normalizeCatalogSearch,
  penPartInterchangeabilityKeys,
  penPartRoles,
} from "./catalog-terminology.js";
import {
  finishOptionSchema,
  idSchema,
  optionalBearingSchema,
  optionalDescriptionSchema,
  sliderMagnetConfigurationSchema,
} from "./collection-input.js";
import {
  type SliderMagnetConfiguration,
  type SliderMagnetLayout,
  sliderMagnetLayoutDetails,
  sliderMagnetLayouts,
} from "./constants.js";
import type { ProductWriteInput } from "./db/catalog/index.js";
import { fountainPenSchema, nibSchema } from "./fountain-pens.js";

/**
 * Product form rules shared by the web app and the API.
 * Browser-safe: the only runtime imports are `zod` and other browser-safe service modules.
 *
 * @packageDocumentation
 */

/** Localization key for a missing required value. */
const requiredMessage = "web.catalog.error.required";

/**
 * Trims a URL, removes trailing slashes, and maps an empty result to `null`.
 *
 * @param value - Optional URL text to normalize.
 * @returns The normalized URL or `null`.
 */
export function normalizeOptionalUrl(value: string): string | null {
  const normalized = value.trim().replace(/\/+$/, "");
  return normalized || null;
}

/**
 * Schema that maps blank optional numeric input to `null` and accepts only positive finite values.
 */
export const positiveDecimalSchema = z
  .union([z.string(), z.number(), z.null(), z.undefined()])
  .transform((value) =>
    value == null || String(value).trim() === "" ? null : String(value).trim(),
  )
  .refine((value) => {
    if (value === null) return true;
    const number = Number(value);
    return Number.isFinite(number) && number > 0;
  }, "web.catalog.error.positive");

/**
 * Localization key used for invalid catalog URLs.
 */
const urlMessage = "web.catalog.error.url";

/**
 * Schema for supported catalog product-type slugs.
 */
export const catalogProductTypeSchema = z.enum([
  "fountain-pen",
  "nib",
  "pen",
  "pen-actuator",
  "pen-clip",
  "pen-mechanism",
  "pen-tip",
  "pen-top-cap",
  "refill",
  "slider",
  "slider-insert",
  "slider-plate",
  "spinner",
  "spinner-button",
]);
/** Product types currently supported by the catalog authoring form. */
export const productTypeSchema = catalogProductTypeSchema;
/** Product types currently accepted by catalog authoring and collection forms. */
export type EditableCatalogProductType = z.infer<typeof productTypeSchema>;
/** Schema for an optional entered dimension and its declared unit. */
export const dimensionMeasurementSchema = z
  .object({
    unit: z.enum(["mm", "in"]),
    value: positiveDecimalSchema,
  })
  .strict()
  .transform(({ unit, value }) => (value === null ? null : { unit, value }))
  .nullable();
/** Schema for an optional entered weight and its declared unit. */
export const weightMeasurementSchema = z
  .object({
    unit: z.enum(["g", "oz"]),
    value: positiveDecimalSchema,
  })
  .strict()
  .transform(({ unit, value }) => (value === null ? null : { unit, value }))
  .nullable();
/**
 * Schema for non-empty names that produce a usable slug.
 */
export const slugNameSchema = z
  .string()
  .trim()
  .min(1, requiredMessage)
  .refine((value) => slugify(value).length > 0, requiredMessage);
/**
 * Schema that accepts blank or HTTP(S) URLs and normalizes blanks to `null`.
 */
export const optionalUrlSchema = z
  .string()
  .trim()
  .refine((value) => isWebUrl(normalizeOptionalUrl(value)), urlMessage)
  .transform((value) => normalizeOptionalUrl(value) || null);

/** Ordered product links with per-row URL and duplicate validation. */
const productLinksSchema = z
  .array(optionalUrlSchema)
  .transform((links) => links.filter((link): link is string => link !== null))
  .superRefine((links, context) => {
    const firstIndexByUrl = new Map<string, number>();
    for (const [index, link] of links.entries()) {
      if (firstIndexByUrl.has(link))
        context.addIssue({
          code: "custom",
          message: "web.catalog.error.duplicateProductLink",
          path: [index],
        });
      else firstIndexByUrl.set(link, index);
    }
  });

/**
 * Checks whether an optional URL uses HTTP or HTTPS.
 *
 * @param value - Optional URL text to validate.
 * @returns `true` for `null` or a parseable HTTP(S) URL.
 */
function isWebUrl(value: string | null) {
  if (value === null) return true;
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/**
 * Builds the order-independent identity of a material combination.
 *
 * @param combination - Canonical material pairs to identify.
 * @returns Stable sorted combination identity.
 */
export function materialCombinationSignature(combination: {
  /** Canonical material pairs in the combination. */
  materials: readonly {
    /** General material identifier. */
    materialId: number;
    /** Optional alloy or grade identifier. */
    materialSpecificId: number | null;
  }[];
}) {
  return combination.materials
    .map(
      ({ materialId, materialSpecificId }) =>
        `${materialId}:${materialSpecificId ?? "general"}`,
    )
    .sort()
    .join("|");
}

/** A complete product alias using the existing normalized-name and length rules. */
const productAliasSchema = z
  .string()
  .trim()
  .min(1, "web.catalog.aliases.required")
  .max(80, "web.catalog.aliases.tooLong")
  .refine(
    (name) => Boolean(normalizeCatalogSearch(name)),
    "web.catalog.aliases.required",
  );

/** Complete product aliases with case, accent, and whitespace-insensitive uniqueness. */
export const productAliasesSchema = z
  .array(productAliasSchema)
  .superRefine((aliases, context) => {
    const normalized = aliases.map(normalizeCatalogSearch);
    if (new Set(normalized).size !== normalized.length)
      context.addIssue({
        code: "custom",
        message: "web.catalog.aliases.duplicate",
      });
  });

/**
 * Product form fields before the cross-field rules; apply {@link refineProductForm} after changing them.
 */
export const productFormObjectSchema = z
  .object({
    // Creates the product even when similar ones exist; edits ignore it.
    confirmed: z.boolean().default(false),
    fountainPen: fountainPenSchema.optional(),
    nib: nibSchema.optional(),
    aliases: productAliasesSchema.default([]),
    bearing: optionalBearingSchema,
    buttonDiameter: dimensionMeasurementSchema,
    compatibleButtonId: idSchema.nullable(),
    compatiblePartProductIds: z.array(idSchema).default([]),
    penPartRoles: z.array(z.enum(penPartRoles)).optional(),
    actuatedMechanismProductIds: z.array(idSchema).optional(),
    actuatingPartProductIds: z.array(idSchema).optional(),
    customizationConfirmedPartProductIds: z.array(idSchema).default([]),
    interchangeableParts: z
      .object({
        tip: z.boolean(),
        clip: z.boolean(),
        topCap: z.boolean(),
        actuator: z.boolean(),
        mechanism: z.boolean(),
      })
      .nullable()
      .optional(),
    refillCompatibility: z
      .array(
        z.object({
          targetGroupId: idSchema.nullable(),
          targetRefillProductId: idSchema.nullable(),
        }),
      )
      .default([]),
    description: optionalDescriptionSchema,
    diameter: dimensionMeasurementSchema,
    finishOptions: z.array(finishOptionSchema),
    includedInsertProductId: idSchema.nullable(),
    includedPlateProductId: idSchema.nullable(),
    length: dimensionMeasurementSchema,
    makerId: idSchema,
    productLinks: productLinksSchema,
    magnetConfiguration: sliderMagnetConfigurationSchema
      .nullable()
      .default(null),
    magnetLayout: z.enum(sliderMagnetLayouts).nullable(),
    mechanismId: idSchema.nullable().default(null),
    materialAssignments: z.array(
      z.object({
        materials: z
          .array(
            z.object({
              materialId: idSchema,
              materialSpecificId: idSchema.nullable(),
            }),
          )
          .min(1),
        weight: weightMeasurementSchema.default(null),
      }),
    ),
    name: slugNameSchema,
    productId: idSchema.nullable(),
    productTypeSlug: productTypeSchema,
    refillModel: z.string().trim().max(200).nullable().default(null),
    reason: z.string().trim().max(1000).optional(),
    spinDiameter: dimensionMeasurementSchema,
    thickness: dimensionMeasurementSchema,
    thicknessWithButton: dimensionMeasurementSchema,
    weight: weightMeasurementSchema,
    width: dimensionMeasurementSchema,
    usesInserts: z.boolean().nullable(),
  })
  .strict();

/** Product form fields; `productId` is `null` for a new product and absent when the route carries it. */
export type ProductFormFields = Omit<
  z.output<typeof productFormObjectSchema>,
  "productId"
> & {
  /** Product being edited, or `null` for a new product. */
  productId?: number | null;
};

/**
 * Applies the product form's cross-field and product-type rules.
 *
 * @param fields - Parsed product form fields.
 * @param context - Zod refinement context that collects issues.
 */
export function refineProductForm(
  {
    bearing,
    buttonDiameter,
    compatibleButtonId,
    compatiblePartProductIds,
    diameter,
    finishOptions,
    includedInsertProductId,
    includedPlateProductId,
    length,
    materialAssignments,
    magnetConfiguration,
    magnetLayout,
    mechanismId,
    fountainPen,
    nib,
    productId,
    productTypeSlug,
    penPartRoles: selectedPartRoles,
    actuatedMechanismProductIds,
    actuatingPartProductIds,
    refillCompatibility,
    refillModel,
    spinDiameter,
    thickness,
    thicknessWithButton,
    weight,
    width,
    usesInserts,
  }: ProductFormFields,
  context: z.RefinementCtx,
): void {
  if (fountainPen !== undefined && productTypeSlug !== "fountain-pen")
    context.addIssue({
      code: "custom",
      path: ["fountainPen"],
      message: "web.catalog.error.form",
    });
  if (nib !== undefined && productTypeSlug !== "nib")
    context.addIssue({
      code: "custom",
      path: ["nib"],
      message: "web.catalog.error.form",
    });
  if (productTypeSlug === "nib" && productId === null && nib === undefined)
    context.addIssue({
      code: "custom",
      path: ["nib"],
      message: requiredMessage,
    });
  if (
    productTypeSlug === "nib" &&
    (materialAssignments.length !== 1 ||
      materialAssignments[0]?.materials.length !== 1)
  )
    context.addIssue({
      code: "custom",
      path: ["materialAssignments"],
      message: "web.nib.validation.baseMaterial",
    });
  if (
    selectedPartRoles !== undefined &&
    (new Set(selectedPartRoles).size !== selectedPartRoles.length ||
      (Object.hasOwn(penPartInterchangeabilityKeys, productTypeSlug)
        ? !selectedPartRoles.some((role) => `pen-${role}` === productTypeSlug)
        : selectedPartRoles.length > 0))
  )
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["penPartRoles"],
    });
  if (
    new Set(compatiblePartProductIds).size !== compatiblePartProductIds.length
  ) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["compatiblePartProductIds"],
    });
  }
  if (productTypeSlug !== "pen" && compatiblePartProductIds.length) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["compatiblePartProductIds"],
    });
  }
  if (
    (productTypeSlug === "pen" ||
      productTypeSlug.startsWith("pen-") ||
      productTypeSlug === "refill") &&
    (bearing !== null ||
      buttonDiameter !== null ||
      compatibleButtonId !== null ||
      diameter !== null ||
      length !== null ||
      spinDiameter !== null ||
      thickness !== null ||
      thicknessWithButton !== null ||
      weight !== null ||
      width !== null ||
      usesInserts !== null ||
      magnetLayout !== null ||
      magnetConfiguration !== null ||
      includedInsertProductId !== null ||
      includedPlateProductId !== null)
  ) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["productTypeSlug"],
    });
  }
  if (productTypeSlug === "refill" && !refillModel) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.required",
      path: ["refillModel"],
    });
  }
  if (productTypeSlug !== "refill" && refillModel !== null) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["refillModel"],
    });
  }
  if (productTypeSlug !== "pen" && refillCompatibility.length) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["refillCompatibility"],
    });
  }
  const compatibilityKeys = refillCompatibility.flatMap(
    ({ targetGroupId, targetRefillProductId }, index) => {
      if ((targetGroupId === null) === (targetRefillProductId === null)) {
        context.addIssue({
          code: "custom",
          message: "web.catalog.error.form",
          path: ["refillCompatibility", index],
        });
        return [];
      }
      return [
        targetGroupId === null
          ? `refill:${targetRefillProductId}`
          : `group:${targetGroupId}`,
      ];
    },
  );
  if (new Set(compatibilityKeys).size !== compatibilityKeys.length) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["refillCompatibility"],
    });
  }
  for (const key of [
    "actuatedMechanismProductIds",
    "actuatingPartProductIds",
  ] as const) {
    const ids =
      key === "actuatedMechanismProductIds"
        ? actuatedMechanismProductIds
        : actuatingPartProductIds;
    if (ids && new Set(ids).size !== ids.length)
      context.addIssue({
        code: "custom",
        message: "web.pens.actuation.invalid",
        path: [key],
      });
  }
  if (productTypeSlug === "pen-mechanism" && mechanismId === null) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.required",
      path: ["mechanismId"],
    });
  }
  if (productTypeSlug !== "pen-mechanism" && mechanismId !== null) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["mechanismId"],
    });
  }
  if (productTypeSlug !== "refill" && !materialAssignments.length) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.required",
      path: ["materialAssignments"],
    });
  }
  if (
    productTypeSlug === "refill" &&
    (materialAssignments.length || finishOptions.length)
  ) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["materialAssignments"],
    });
  }
  if (
    productTypeSlug !== "spinner" &&
    (bearing !== null || spinDiameter !== null)
  ) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: [bearing !== null ? "bearing" : "spinDiameter"],
    });
  }
  if (productTypeSlug === "slider" && usesInserts === null) {
    context.addIssue({
      code: "custom",
      message: "web.slider.validation.capabilityRequired",
      path: ["usesInserts"],
    });
  }
  if (productTypeSlug !== "slider" && usesInserts !== null) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["usesInserts"],
    });
  }
  if (
    productTypeSlug !== "slider" &&
    productTypeSlug !== "slider-insert" &&
    magnetLayout !== null
  ) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["magnetLayout"],
    });
  }
  if (productTypeSlug === "slider-insert" && magnetLayout === null) {
    context.addIssue({
      code: "custom",
      message: "web.slider.validation.layoutRequired",
      path: ["magnetLayout"],
    });
  }
  if (productTypeSlug !== "slider" && magnetConfiguration !== null) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["magnetConfiguration"],
    });
  }
  if (magnetConfiguration && magnetLayout) {
    const slots = sliderMagnetLayoutDetails[magnetLayout].slotsPerSide;
    if (
      magnetConfiguration.sideA.length !== slots ||
      (magnetConfiguration.sideB !== null &&
        magnetConfiguration.sideB.length !== slots)
    ) {
      context.addIssue({
        code: "custom",
        message: "web.slider.validation.completeConfiguration",
        path: ["magnetConfiguration"],
      });
    }
  }
  if (productTypeSlug !== "slider" && includedInsertProductId !== null) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["includedInsertProductId"],
    });
  }
  if (usesInserts !== true && includedInsertProductId !== null) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["includedInsertProductId"],
    });
  }
  if (
    productTypeSlug === "slider" &&
    (includedInsertProductId === null) !== (magnetLayout !== null)
  ) {
    context.addIssue({
      code: "custom",
      message: "web.slider.validation.layoutRequired",
      path: ["magnetLayout"],
    });
  }
  if (productTypeSlug !== "slider" && includedPlateProductId !== null) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["includedPlateProductId"],
    });
  }
  if (
    (productTypeSlug === "slider-plate" ||
      productTypeSlug === "slider-insert") &&
    [weight, length, width, thickness].some(
      (measurement) => measurement !== null,
    )
  ) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["weight"],
    });
  }
  if (productTypeSlug === "slider-insert" && materialAssignments.length !== 1) {
    context.addIssue({
      code: "custom",
      message: "web.slider.validation.insertMaterial",
      path: ["materialAssignments"],
    });
  }
  if (productTypeSlug === "slider-insert" && finishOptions.length) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["finishOptions"],
    });
  }
  const materialCombinations = materialAssignments.map((assignment) => {
    const pairs = assignment.materials.map(
      ({ materialId, materialSpecificId }) =>
        `${materialId}:${materialSpecificId ?? "general"}`,
    );
    if (new Set(pairs).size !== pairs.length)
      context.addIssue({
        code: "custom",
        message: "web.materials.validation.duplicateAssignment",
        path: ["materialAssignments"],
      });
    return materialCombinationSignature(assignment);
  });
  if (new Set(materialCombinations).size !== materialCombinations.length)
    context.addIssue({
      code: "custom",
      message: "web.materials.validation.duplicateAssignment",
      path: ["materialAssignments"],
    });
  if (
    !["slider", "spinner", "spinner-button"].includes(productTypeSlug) &&
    materialAssignments.some(({ weight }) => weight !== null)
  )
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["materialAssignments"],
    });
  const signatures = finishOptions.map(
    ({ colorEffectId, colorIds, finishIds, patternId }) =>
      `${finishIds.join(",")}|${colorEffectId ?? ""}|${colorIds.join(",")}|${patternId ?? ""}`,
  );
  if (new Set(signatures).size !== signatures.length) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.duplicateFinishOption",
      path: ["finishOptions"],
    });
  }
}

/** Validated product form, including the product-type rules. */
export const productFormSchema =
  productFormObjectSchema.superRefine(refineProductForm);

/** Validates an explicit whole-product deletion acknowledgement and optional staff reason. */
export const productDeletionSchema = z.object({
  confirmed: z.literal(true),
  productId: idSchema,
  reason: z.string().trim().max(1000, requiredMessage).optional(),
});

/** Makes a product private or public, with an optional staff reason. */
export const productVisibilitySchema = z.object({
  isPrivate: z.boolean(),
  productId: idSchema,
  reason: z.string().max(1000).optional(),
});

/**
 * Maps parsed product form fields to the catalog write input.
 *
 * @param fields - Parsed product form fields.
 * @param actor - Authenticated actor writing the product.
 * @param slug - Unused slug for the product's name within its type.
 * @returns Input for `createProduct` or `updateProduct`, without `productId`.
 */
export function toProductWriteInput(
  fields: ProductFormFields,
  actor: Actor,
  slug: string,
): ProductWriteInput {
  return {
    actor,
    fountainPen: fields.fountainPen,
    nib: fields.nib,
    aliases: fields.aliases,
    actuatedMechanismProductIds: fields.actuatedMechanismProductIds,
    actuatingPartProductIds: fields.actuatingPartProductIds,
    compatiblePartProductIds: fields.compatiblePartProductIds,
    customizationConfirmedPartProductIds:
      fields.customizationConfirmedPartProductIds,
    interchangeableParts: fields.interchangeableParts ?? undefined,
    penPartRoles: Object.hasOwn(
      penPartInterchangeabilityKeys,
      fields.productTypeSlug,
    )
      ? fields.penPartRoles
      : undefined,
    description: fields.description,
    finishOptions: fields.finishOptions.map(
      ({ colorEffectId, colorIds, finishIds, patternId }) => ({
        colorEffectId,
        colorIds,
        finishIds,
        patternId,
      }),
    ),
    makerId: fields.makerId,
    productLinks: fields.productLinks,
    magnetConfiguration:
      fields.magnetConfiguration as SliderMagnetConfiguration | null,
    magnetLayout: fields.magnetLayout as SliderMagnetLayout | null,
    mechanismId: fields.mechanismId,
    materialAssignments: fields.materialAssignments,
    includedInsertProductId: fields.includedInsertProductId,
    includedPlateProductId: fields.includedPlateProductId,
    name: fields.name,
    productTypeSlug: fields.productTypeSlug,
    refillModel: fields.refillModel,
    refillCompatibility: fields.refillCompatibility,
    reason: fields.reason,
    slug,
    specs: {
      bearing: fields.bearing,
      buttonDiameter: fields.buttonDiameter,
      compatibleButtonId: fields.compatibleButtonId,
      diameter: fields.diameter,
      length: fields.length,
      spinDiameter: fields.spinDiameter,
      thickness: fields.thickness,
      thicknessWithButton: fields.thicknessWithButton,
      weight: fields.weight,
      width: fields.width,
      usesInserts: fields.usesInserts,
    },
  };
}
