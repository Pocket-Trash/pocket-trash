import { z } from "zod";
import { sliderMagnetGrades } from "./constants.js";
import type {
  OwnershipEntryReason,
  OwnershipExitReason,
  ProductWriteFinishOption,
} from "./db/catalog/index.js";
import { fountainPenItemSchema, nibItemSchema } from "./fountain-pens.js";

/**
 * Collection and collection-item input rules shared by the web app and the API.
 * Browser-safe: runtime imports stay limited to `zod`, `constants`, and `fountain-pens`.
 *
 * @packageDocumentation
 */

/** Localization key used for missing required input. */
const requiredMessage = "web.catalog.error.required";

/** Entry reasons offered for a new ownership period. */
export const collectionOwnershipEntryReasons = [
  "purchase",
  "gift",
  "trade",
  "made",
  "other",
  "unknown",
] as const satisfies readonly OwnershipEntryReason[];

/** Exit reasons offered when an ownership period ends. */
export const collectionOwnershipExitReasons = [
  "sale",
  "gift",
  "trade",
  "lost",
  "disposed",
  "other",
] as const satisfies readonly OwnershipExitReason[];

/** Compact row-major slider magnet snapshot accepted by forms. */
export const sliderMagnetConfigurationSchema = z.object({
  sideA: z.array(z.enum(sliderMagnetGrades).nullable()),
  sideB: z.array(z.enum(sliderMagnetGrades).nullable()).nullable(),
});

/** Pen product types supported by owned-item configuration. */
export const penCollectionProductTypeSchema = z.enum([
  "fountain-pen",
  "nib",
  "pen",
  "pen-actuator",
  "pen-clip",
  "pen-mechanism",
  "pen-tip",
  "pen-top-cap",
]);

/** Product types supported by the standalone collection-item editor. */
export const collectionProductTypeSchema = z.enum([
  "fountain-pen",
  "nib",
  "pen",
  "pen-actuator",
  "pen-clip",
  "pen-mechanism",
  "pen-tip",
  "pen-top-cap",
  "slider",
  "slider-insert",
  "slider-plate",
  "spinner",
  "spinner-button",
]);
/**
 * Checks whether a collection product type uses the Pen add path.
 *
 * @param value - Collection product type to check.
 * @returns Whether the type is a Pen or Pen part.
 */
export function isPenCollectionProductType(
  value: CollectionProductType,
): value is z.infer<typeof penCollectionProductTypeSchema> {
  return penCollectionProductTypeSchema.safeParse(value).success;
}

/** Product types supported by collection-item creation and editing. */
export type CollectionProductType = z.infer<typeof collectionProductTypeSchema>;

/**
 * Schema for positive integer identifiers.
 */
export const idSchema = z
  .number(requiredMessage)
  .int(requiredMessage)
  .positive(requiredMessage);

/** Strict calendar date accepted by ownership lifecycle forms. */
export const effectiveDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "web.collections.lifecycle.error.date")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return (
      !Number.isNaN(parsed.valueOf()) &&
      parsed.toISOString().slice(0, 10) === value
    );
  }, "web.collections.lifecycle.error.date");

/** Initial acquisition fields for a newly created physical item. */
export const ownershipStartSchema = z.object({
  effectiveStartDate: effectiveDateSchema.nullable(),
  entryReason: z.enum(collectionOwnershipEntryReasons),
});

/** Lifecycle correction, departure, or reacquisition fields. */
export const ownershipWriteSchema = ownershipStartSchema
  .extend({
    effectiveEndDate: effectiveDateSchema.nullable(),
    exitReason: z.enum(collectionOwnershipExitReasons).nullable(),
    periodId: idSchema.nullable(),
  })
  .superRefine((input, context) => {
    if ((input.effectiveEndDate === null) !== (input.exitReason === null)) {
      context.addIssue({
        code: "custom",
        message: "web.collections.lifecycle.error.departure",
        path: ["effectiveEndDate"],
      });
    }
    if (
      input.effectiveStartDate !== null &&
      input.effectiveEndDate !== null &&
      input.effectiveEndDate < input.effectiveStartDate
    ) {
      context.addIssue({
        code: "custom",
        message: "web.collections.lifecycle.error.order",
        path: ["effectiveEndDate"],
      });
    }
  });

/**
 * Schema for a non-empty trimmed display name.
 */
export const displayNameSchema = z.string().trim().min(1, requiredMessage);

/**
 * Schema that preserves nonblank descriptions, limits them to 5,000 characters, and maps whitespace-only values to `null`.
 */
export const optionalDescriptionSchema = z
  .string()
  .max(5000, "web.catalog.error.descriptionLength")
  .transform((value) => (value.trim() ? value : null));

/**
 * Schema that trims bearing descriptions, limits them to 200 characters, and maps blanks to `null`.
 */
export const optionalBearingSchema = z
  .string()
  .trim()
  .max(200, "web.catalog.error.bearingLength")
  .transform((value) => value || null);

/**
 * Schema that validates finish, color, and color-effect combinations.
 */
export const finishOptionSchema = z
  .object({
    colorEffectId: idSchema.nullable(),
    colorEffectSlug: z.enum(["solid", "fade"]).nullable(),
    colorIds: z.array(idSchema),
    finishIds: z.array(idSchema),
    patternId: idSchema.nullable(),
  })
  .superRefine((option, context) => {
    if (
      option.finishIds.length === 0 &&
      option.colorIds.length === 0 &&
      option.patternId === null
    ) {
      context.addIssue({
        code: "custom",
        message: "web.catalog.error.form",
        path: ["finishIds"],
      });
    }
    if (new Set(option.finishIds).size !== option.finishIds.length) {
      context.addIssue({
        code: "custom",
        message: "web.catalog.error.duplicateFinishOption",
        path: ["finishIds"],
      });
    }
    if (new Set(option.colorIds).size !== option.colorIds.length) {
      context.addIssue({
        code: "custom",
        message: "web.catalog.error.duplicateFinishOption",
        path: ["colorIds"],
      });
    }
    if (
      option.colorIds.length === 0 &&
      (option.colorEffectId !== null || option.colorEffectSlug !== null)
    ) {
      context.addIssue({
        code: "custom",
        message: "web.catalog.error.colorEffectWithoutColors",
        path: ["colorEffectId"],
      });
    }
    if (
      option.colorIds.length > 0 &&
      (option.colorEffectId === null || option.colorEffectSlug === null)
    ) {
      context.addIssue({
        code: "custom",
        message: "web.catalog.error.colorEffectRequired",
        path: ["colorEffectId"],
      });
    }
    if (option.colorEffectSlug === "fade" && option.colorIds.length < 2) {
      context.addIssue({
        code: "custom",
        message: "web.catalog.error.fadeColors",
        path: ["colorIds"],
      });
    }
    if (option.colorEffectSlug === "solid" && option.colorIds.length !== 1) {
      context.addIssue({
        code: "custom",
        message: "web.catalog.error.form",
        path: ["colorIds"],
      });
    }
  });

/**
 * Schema for collection names, privacy, summaries, descriptions, and audit reasons.
 */
export const collectionWriteSchema = z.object({
  description: optionalDescriptionSchema.nullable(),
  isPrivate: z.boolean(),
  name: z.string().trim().min(2, requiredMessage).max(80, requiredMessage),
  reason: z.string().trim().max(1000).optional(),
  summary: z
    .string()
    .trim()
    .max(200, requiredMessage)
    .nullable()
    .optional()
    .default(null)
    .transform((value) => value || null),
});

/** Exact non-negative money validated before reaching the metadata service. */
export const collectionMoneySchema = z.object({
  amountMinor: z
    .number("web.collectionItemMetadata.moneyAmountError")
    .int("web.collectionItemMetadata.moneyAmountError")
    .nonnegative("web.collectionItemMetadata.moneyAmountError")
    .max(
      Number.MAX_SAFE_INTEGER,
      "web.collectionItemMetadata.moneyAmountError",
    ),
  currencyCode: z.enum(
    ["CAD", "USD", "EUR", "GBP", "AUD", "JPY", "CHF", "NZD"],
    "web.collectionItemMetadata.moneyCurrencyError",
  ),
});

/** Trimmed, bounded Markdown note drafts with independent visibility and ordering. */
export const collectionItemNoteSchema = z.object({
  id: z
    .string("web.collectionItemMetadata.saveError")
    .trim()
    .min(1, "web.collectionItemMetadata.saveError")
    .max(100, "web.collectionItemMetadata.saveError")
    .optional(),
  name: z
    .string("web.collectionItemMetadata.noteNameError")
    .trim()
    .refine(
      (value) => [...value].length >= 1 && [...value].length <= 100,
      "web.collectionItemMetadata.noteNameError",
    ),
  content: z
    .string("web.collectionItemMetadata.noteContentError")
    .trim()
    .refine(
      (value) => [...value].length >= 5 && [...value].length <= 2000,
      "web.collectionItemMetadata.noteContentError",
    ),
  isPublic: z.boolean("web.collectionItemMetadata.saveError").default(false),
  position: z
    .number("web.collectionItemMetadata.notePositionError")
    .int("web.collectionItemMetadata.notePositionError")
    .nonnegative("web.collectionItemMetadata.notePositionError"),
});

/** Owner-only structured metadata accepted at the item write boundary. */
export const collectionItemMetadataSchema = z.object({
  notes: z.array(collectionItemNoteSchema).optional(),
  pricePaid: collectionMoneySchema.extend({ isPublic: z.boolean() }).optional(),
  priceSold: collectionMoneySchema.optional(),
  statuses: z.object({
    public: z.array(
      z.enum(
        ["grail", "favorite", "want_to_sell", "want_to_trade", "sold"],
        "web.collectionItemMetadata.statusError",
      ),
    ),
    private: z.array(
      z.enum(
        ["grail", "favorite", "want_to_sell", "want_to_trade", "sold"],
        "web.collectionItemMetadata.statusError",
      ),
    ),
  }),
  saleDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "web.collectionItemMetadata.saleDateError")
    .optional(),
});

/** One explicit owned actuator/mechanism pairing authored in an item draft. */
export const installedPenActuationSchema = z.object({
  actuatorCollectionItemId: idSchema,
  mechanismCollectionItemId: idSchema,
  customizationConfirmed: z.boolean().optional(),
});

/** Create-item fields before cross-field rules; extend this, then apply {@link refineCollectionAdd}. */
export const collectionAddObjectSchema = z.object({
  fountainPen: fountainPenItemSchema.optional(),
  nib: nibItemSchema.optional(),
  materialAssignmentIds: z.array(idSchema).min(1).max(200).optional(),
  bearing: optionalBearingSchema,
  buttonCustomFinish: finishOptionSchema.nullable(),
  buttonFinishOptionId: idSchema.nullable(),
  buttonMaterialAssignmentId: idSchema.nullable(),
  buttonProductId: idSchema.nullable(),
  collectionId: idSchema.nullable().optional().default(null),
  confirmed: z.boolean(),
  customFinish: finishOptionSchema.nullable(),
  isPrivate: z.boolean().optional(),
  displayName: displayNameSchema,
  description: optionalDescriptionSchema,
  finishOptionId: idSchema.nullable(),
  materialAssignmentId: idSchema.nullable(),
  newCollection: collectionWriteSchema.nullable().optional().default(null),
  metadata: collectionItemMetadataSchema.optional(),
  ownership: ownershipStartSchema.default({
    effectiveStartDate: null,
    entryReason: "unknown",
  }),
  productId: idSchema,
  productTypeSlug: collectionProductTypeSchema,
  installedPenPartCollectionItemIds: z.array(idSchema).default([]),
  customizationConfirmedPartCollectionItemIds: z.array(idSchema).default([]),
  installedPenActuations: z.array(installedPenActuationSchema).optional(),
  installedRefillOfferingId: idSchema.nullable().default(null),
  installedRefillProductId: idSchema.nullable().default(null),
  serialNumber: z
    .string()
    .trim()
    .min(1, requiredMessage)
    .max(200)
    .nullable()
    .default(null),
});

/**
 * Cross-field rules for creating a collection item.
 *
 * @param input - Parsed create-item fields.
 * @param context - Zod refinement context.
 */
export function refineCollectionAdd(
  input: z.infer<typeof collectionAddObjectSchema>,
  context: z.RefinementCtx,
): void {
  if (
    input.fountainPen !== undefined &&
    input.productTypeSlug !== "fountain-pen"
  )
    context.addIssue({
      code: "custom",
      path: ["fountainPen"],
      message: "web.catalog.error.form",
    });
  if (input.nib !== undefined && input.productTypeSlug !== "nib")
    context.addIssue({
      code: "custom",
      path: ["nib"],
      message: "web.catalog.error.form",
    });
  if (
    input.materialAssignmentIds !== undefined &&
    input.productTypeSlug !== "fountain-pen"
  )
    context.addIssue({
      code: "custom",
      path: ["materialAssignmentIds"],
      message: "web.catalog.error.form",
    });
  const finishCount = [input.finishOptionId, input.customFinish].filter(
    (value) => value !== null,
  ).length;
  if (finishCount > 1) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.productFinishRequired",
      path: ["finishOptionId"],
    });
  }
  const buttonFinishCount = [
    input.buttonFinishOptionId,
    input.buttonCustomFinish,
  ].filter((value) => value !== null).length;
  if (
    buttonFinishCount > 1 ||
    (input.productTypeSlug !== "spinner" &&
      (input.buttonProductId !== null ||
        input.buttonMaterialAssignmentId !== null ||
        buttonFinishCount > 0)) ||
    (input.buttonProductId === null &&
      (input.buttonMaterialAssignmentId !== null || buttonFinishCount > 0)) ||
    (input.buttonProductId !== null &&
      input.buttonMaterialAssignmentId === null)
  ) {
    context.addIssue({
      code: "custom",
      message: requiredMessage,
      path: ["buttonProductId"],
    });
  }
  if (input.productTypeSlug !== "spinner" && input.bearing !== null) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["bearing"],
    });
  }
  if (
    !input.productTypeSlug.startsWith("pen") &&
    input.materialAssignmentId === null &&
    !(
      input.productTypeSlug === "fountain-pen" &&
      input.materialAssignmentIds?.length
    )
  ) {
    context.addIssue({
      code: "custom",
      message: requiredMessage,
      path: ["materialAssignmentId"],
    });
  }
  if (
    input.productTypeSlug !== "pen" &&
    (input.installedRefillProductId !== null ||
      input.installedRefillOfferingId !== null)
  ) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.form",
      path: ["installedRefillProductId"],
    });
  }
}

/** Validated create-item fields, including optional owner metadata. */
export const collectionAddSchema =
  collectionAddObjectSchema.superRefine(refineCollectionAdd);

/** Parsed create-item input. */
export type CollectionAddInput = z.output<typeof collectionAddSchema>;

/** Edit-item fields before cross-field rules; extend this, then apply {@link refineCollectionEdit}. */
export const collectionEditObjectSchema = z.object({
  fountainPen: fountainPenItemSchema.optional(),
  nib: nibItemSchema.optional(),
  materialAssignmentIds: z.array(idSchema).min(1).max(200).optional(),
  bearing: optionalBearingSchema,
  collectionId: idSchema.optional(),
  collectionItemId: idSchema,
  installedPenPartCollectionItemIds: z.array(idSchema).optional(),
  customizationConfirmedPartCollectionItemIds: z.array(idSchema).optional(),
  installedPenActuations: z.array(installedPenActuationSchema).optional(),
  customFinish: finishOptionSchema.nullable().optional(),
  isPrivate: z.boolean().optional(),
  displayName: displayNameSchema,
  description: optionalDescriptionSchema,
  finishOptionId: idSchema.nullable().optional(),
  installedButton: z
    .object({
      collectionItemId: idSchema,
      customFinish: finishOptionSchema.nullable().optional(),
      finishOptionId: idSchema.nullable().optional(),
      materialAssignmentId: idSchema.nullable().optional(),
    })
    .nullable()
    .optional(),
  installedInsert: z
    .object({ collectionItemId: idSchema })
    .nullable()
    .optional(),
  installedPlate: z
    .object({ collectionItemId: idSchema })
    .nullable()
    .optional(),
  installedRefillOfferingId: idSchema.nullable().optional(),
  installedRefillProductId: idSchema.nullable().optional(),
  magnetConfiguration: sliderMagnetConfigurationSchema.nullable().optional(),
  materialAssignmentId: idSchema.nullable().optional(),
  metadata: collectionItemMetadataSchema.optional(),
  ownership: ownershipWriteSchema.optional(),
  reason: z.string().trim().max(1000).optional(),
  serialNumber: z
    .string()
    .trim()
    .min(1, requiredMessage)
    .max(200)
    .nullable()
    .optional(),
});

/**
 * Cross-field rules for editing a collection item.
 *
 * @param input - Parsed edit-item fields.
 * @param context - Zod refinement context.
 */
export function refineCollectionEdit(
  input: z.infer<typeof collectionEditObjectSchema>,
  context: z.RefinementCtx,
): void {
  if (input.finishOptionId != null && input.customFinish != null) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.productFinishRequired",
      path: ["finishOptionId"],
    });
  }
  if (
    input.installedButton?.finishOptionId != null &&
    input.installedButton.customFinish != null
  ) {
    context.addIssue({
      code: "custom",
      message: "web.catalog.error.productFinishRequired",
      path: ["installedButton", "finishOptionId"],
    });
  }
}

/**
 * Schema for editing a collection item and its optional installed components.
 */
export const collectionEditSchema =
  collectionEditObjectSchema.superRefine(refineCollectionEdit);

/**
 * Maps a parsed collection edit to the service input. An omitted finish stays
 * omitted, so the service keeps the saved one; `null` still clears it.
 *
 * @template T - Edit fields, whole or partial.
 * @param data - Parsed collection edit, whole or partial.
 * @returns Service input without the actor.
 */
export function toCollectionItemUpdate<
  T extends Partial<
    Pick<
      z.infer<typeof collectionEditSchema>,
      "customFinish" | "installedButton"
    >
  >,
>(data: T) {
  return {
    ...data,
    customFinish: data.customFinish && toFinishWriteOption(data.customFinish),
    installedButton: data.installedButton && {
      ...data.installedButton,
      customFinish:
        data.installedButton.customFinish &&
        toFinishWriteOption(data.installedButton.customFinish),
    },
  };
}

/**
 * Removes validation-only color-effect metadata from a finish option.
 *
 * @param option - Validated finish option to convert.
 * @returns The database write shape for the finish option.
 */
export function toFinishWriteOption(
  option: z.infer<typeof finishOptionSchema>,
): ProductWriteFinishOption {
  return {
    colorEffectId: option.colorEffectId,
    colorIds: option.colorIds,
    finishIds: option.finishIds,
    patternId: option.patternId,
  };
}

/** Confirmed collection deletion with an optional same-owner move destination. */
export const collectionDeletionSchema = z.object({
  collectionId: idSchema,
  confirmed: z.literal(true),
  destinationCollectionId: idSchema.nullable(),
  reason: z.string().trim().max(1000, requiredMessage).optional(),
});

/** Confirmed permanent deletion of one collection item. */
export const collectionItemDeletionSchema = z.object({
  collectionItemId: idSchema,
  confirmed: z.literal(true),
  reason: z.string().trim().max(1000, requiredMessage).optional(),
});

/** Makes a collection private or public. */
export const collectionVisibilitySchema = z.object({
  collectionId: idSchema,
  isPrivate: z.boolean(),
  reason: z.string().max(1000).optional(),
});

/** Makes a collection item private or public. */
export const collectionItemVisibilitySchema = z.object({
  collectionItemId: idSchema,
  isPrivate: z.boolean(),
  reason: z.string().max(1000).optional(),
});

/** Selects a collection cover image, or clears it with `null`. */
export const collectionCoverSchema = z.object({
  collectionId: idSchema,
  imageId: idSchema.nullable(),
  reason: z.string().trim().max(1000).optional(),
});

/** Creates a collection (`collectionId: null`) or updates an existing one. */
export const collectionSaveSchema = collectionWriteSchema.extend({
  collectionId: idSchema.nullable(),
});

/** Soft-deletes one maker, material, product, or collection-item image. */
export const catalogImageDeletionSchema = z.object({
  imageId: idSchema,
  reason: z.string().trim().max(1000).optional(),
  targetType: z.enum(["maker", "material", "product", "collection_item"]),
});
