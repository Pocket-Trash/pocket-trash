import type {
  CatalogLookup,
  CatalogProduct,
  FountainPenItemDetails,
  NibItemDetails,
  UserCollectionItem,
} from "@package/services";
import {
  fountainPenItemSchema,
  nibItemSchema,
} from "@package/services/fountain-pens";
import { materialCombinationLabel } from "@/lib/catalog";

/** Form-owned nib selection permits an incomplete owned choice until validation/submission. */
export type FountainPenItemDraft = Omit<FountainPenItemDetails, "nib"> & {
  /** Discriminated draft; only owned mode may temporarily omit its item. */
  nib:
    | Exclude<
        FountainPenItemDetails["nib"],
        {
          /** Independently owned mode is represented by the incomplete draft below. */ mode: "owned";
        }
      >
    | {
        /** Selects one independently saved owned nib. */
        mode: "owned";
        /** Owned item, absent until the owner chooses or creates it. */
        ownedNibCollectionItemId: number | null;
        /** Explicit acknowledgment of an unverified or non-replaceable installation. */
        customizationConfirmed: boolean;
      };
};

/** Initial owned choices copy model defaults without creating another collectible.
 * @param product - Selected unnumbered fountain-pen model.
 * @returns Initial section, finial, and default/empty nib state.
 */
export function fountainPenItemDefaults(
  product: CatalogProduct | undefined,
): FountainPenItemDetails {
  const model = product?.fountainPen;
  const section = model?.sectionOptions.find(
    (option) => option.id !== undefined,
  );
  const included = section
    ? section.defaultNibProductId
    : model?.defaultNibProductId;
  return {
    sectionOptionId: section?.id ?? null,
    finialOptionId: model?.finialOptions[0]?.id ?? null,
    nib: included
      ? { mode: "default", defaultNibWidthId: null }
      : { mode: "none" },
  };
}

/** Copies a fixed-material nib model's component defaults into its independent owned snapshot.
 * @param product - Selected material-specific catalog model.
 * @returns Owned component, width, and actual-coating defaults.
 */
export function nibItemDefaults(
  product: CatalogProduct | undefined,
): NibItemDetails {
  const nib = product?.nib;
  const platingStyle = nib?.platingStyles.includes("unplated")
    ? "unplated"
    : (nib?.platingStyles[0] ?? "unplated");
  return {
    widthId: null,
    feedMaterial: nib?.defaultFeedMaterial ?? "plastic",
    housingMaterial: nib?.defaultHousingMaterial ?? "plastic",
    platingStyle,
    coatingMetalId:
      platingStyle === "full" && nib?.platingMetalIds.length === 1
        ? (nib.platingMetalIds[0] ?? null)
        : null,
    bodyCoatingMetalId: null,
    tinesCoatingMetalId: null,
  };
}

/** Resolves only explicit model/section compatibility and declared mounts, never nominal sizes.
 * @param product - Fountain-pen family model.
 * @param value - Current owned section and nib choices.
 * @param nibModel - Material-specific nib model being considered.
 * @returns Whether the catalog declares this installation compatible without a customization exception.
 */
export function fountainPenNibIsCompatible(
  product: CatalogProduct,
  value: FountainPenItemDraft,
  nibModel: CatalogProduct | undefined,
): boolean {
  const model = product.fountainPen;
  if (!model || !nibModel?.nib || model.ownerReplaceableNib === false)
    return false;
  const section = model.sectionOptions.find(
    (option) => option.id === value.sectionOptionId,
  );
  if (model.sectionOptions.length && !section) return false;
  return (
    (section ? section.defaultNibProductId : model.defaultNibProductId) ===
      nibModel.id ||
    (section
      ? section.compatibleNibProductIds
      : model.compatibleNibProductIds
    ).includes(nibModel.id) ||
    Boolean(section?.mountId && nibModel.nib.mountIds.includes(section.mountId))
  );
}

/** Lists available same-owner nib items while retaining the current pen's own installation.
 * @param items - Server-authorized owned-item choices.
 * @param ownerClerkId - Owner of the destination pen, absent before authentication is ready.
 * @param currentPenId - Edited pen; omitted during creation.
 * @returns Unsold, accepted nibs that are not installed on a different pen.
 */
export function availableOwnedNibs(
  items: UserCollectionItem[],
  ownerClerkId: string | null | undefined,
  currentPenId?: number,
): UserCollectionItem[] {
  if (!ownerClerkId) return [];
  const installed = new Set(
    items.flatMap((item) =>
      item.collectionItemId !== currentPenId &&
      item.fountainPen?.nib.mode === "owned"
        ? [item.fountainPen.nib.ownedNibCollectionItemId]
        : [],
    ),
  );
  return items.filter(
    (item) =>
      item.productTypeSlug === "nib" &&
      item.nib !== undefined &&
      item.ownerClerkId === ownerClerkId &&
      (item.ownershipPeriods === undefined ||
        item.ownershipPeriods.some(
          (period) => period.endedRecordedAt === null,
        )) &&
      !item.metadata?.statuses.public.includes("sold") &&
      !item.metadata?.statuses.private.includes("sold") &&
      (item.privacyInheritedFromItemId == null ||
        item.privacyInheritedFromItemId === currentPenId) &&
      item.approvalStatus !== "rejected" &&
      !installed.has(item.collectionItemId),
  );
}

/** Matches service publication rules while leaving the nib's standalone owner preference intact.
 * @param item - Independently owned nib selected for installation.
 * @param products - Authorized catalog choices supplying source moderation and privacy.
 * @returns Whether moderation or source-model visibility requires a private pen.
 */
export function ownedNibBlocksPublication(
  item: UserCollectionItem | undefined,
  products: CatalogProduct[],
): boolean {
  if (!item) return false;
  const model = products.find((product) => product.id === item.productId);
  return (
    item.isAdminPrivate ||
    item.approvalStatus !== "approved" ||
    !model ||
    model.isPrivate ||
    model.isAdminPrivate ||
    model.approvalStatus !== "approved"
  );
}

/** Resolves the included nib for a selected model/section without a synthetic owned nib.
 * @param product - Selected fountain-pen model.
 * @param value - Current section choice.
 * @returns Included model identifier, or null when no nib is included or a section is still required.
 */
export function includedNibModelId(
  product: CatalogProduct,
  value: FountainPenItemDraft,
): number | null {
  const model = product.fountainPen;
  if (!model) return null;
  if (model.sectionOptions.length)
    return (
      model.sectionOptions.find((option) => option.id === value.sectionOptionId)
        ?.defaultNibProductId ?? null
    );
  return model.defaultNibProductId;
}

/** Preserves existing component snapshots unless the owner deliberately changes the material choices.
 * @param product - Current catalog offers.
 * @param item - Existing owned snapshot.
 * @param fallback - Existing single/current material choice, including a retained legacy snapshot.
 * @returns Unambiguous independent offered selections, or the preserved current snapshot.
 */
export function fountainPenMaterialChoices(
  product: CatalogProduct,
  item: UserCollectionItem,
  fallback: CatalogLookup | null,
): CatalogLookup[] {
  const matches = product.materials.filter(
    (assignment) =>
      assignment.materials.length === 1 &&
      item.materials.some(
        (part) =>
          part.id === assignment.materials[0]?.id &&
          part.specific?.id === assignment.materials[0]?.specific?.id,
      ),
  );
  if (
    matches.length === item.materials.length &&
    new Set(matches.map((assignment) => assignment.materials[0]?.id)).size ===
      matches.length
  )
    return matches.map((assignment) => ({
      id: assignment.assignmentId,
      name: materialCombinationLabel(assignment.materials),
      slug: assignment.materials[0]?.slug ?? "",
    }));
  return fallback ? [fallback] : [];
}

/** Validates complete subtype choices without committing the parent or an implicit owned nib.
 * @param product - Selected family or material-specific nib model.
 * @param pen - Controlled pen choices.
 * @param nib - Controlled owned nib snapshot.
 * @param products - Visible nib models for declared fit and widths.
 * @param ownedItems - Owner-authorized physical items.
 * @param ownerClerkId - Destination owner.
 * @param currentPenId - Edited pen, when present.
 * @returns Localized subtype feedback, or undefined when eligible to submit.
 */
export function collectionNibError(
  product: CatalogProduct,
  pen: FountainPenItemDraft,
  nib: NibItemDetails,
  products: CatalogProduct[],
  ownedItems: UserCollectionItem[],
  ownerClerkId: string | null | undefined,
  currentPenId?: number,
): string | undefined {
  if (product.productTypeSlug === "nib") {
    if (!nibItemSchema.safeParse(nib).success)
      return "web.nib.validation.zones";
    if (nib.widthId !== null && !product.nib?.widthIds.includes(nib.widthId))
      return "web.nib.validation.width";
    if (!product.nib?.platingStyles.includes(nib.platingStyle))
      return "web.nib.validation.offering";
    const metals = [
      nib.coatingMetalId,
      nib.bodyCoatingMetalId,
      nib.tinesCoatingMetalId,
    ].filter((id) => id !== null);
    if (metals.some((id) => !product.nib?.platingMetalIds.includes(id)))
      return "web.nib.validation.offering";
  }
  if (product.productTypeSlug !== "fountain-pen") return undefined;
  if (!fountainPenItemSchema.safeParse(pen).success)
    return "web.fountainPen.unavailableNib";
  if (pen.nib.mode === "default") {
    const includedId = includedNibModelId(product, pen);
    if (includedId === null)
      return pen.sectionOptionId === null &&
        product.fountainPen?.sectionOptions.length
        ? "web.fountainPen.sectionRequired"
        : "web.fountainPen.sectionWithoutNib";
    const model = products.find((candidate) => candidate.id === includedId);
    if (
      pen.nib.defaultNibWidthId !== null &&
      !model?.nib?.widthIds.includes(pen.nib.defaultNibWidthId)
    )
      return "web.nib.validation.width";
  }
  if (pen.nib.mode === "owned") {
    const ownedId = pen.nib.ownedNibCollectionItemId;
    const selected = availableOwnedNibs(
      ownedItems,
      ownerClerkId,
      currentPenId,
    ).find((item) => item.collectionItemId === ownedId);
    if (!selected) return "web.fountainPen.unavailableNib";
    if (
      !fountainPenNibIsCompatible(
        product,
        pen,
        products.find((model) => model.id === selected.productId),
      ) &&
      !pen.nib.customizationConfirmed
    )
      return "web.fountainPen.incompatibleNib";
  }
  return undefined;
}
