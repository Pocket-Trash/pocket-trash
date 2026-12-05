import type {
  CatalogProduct,
  NibItemDetails,
  UserCollectionItem,
} from "@package/services";
import {
  nibComponentMaterials,
  nibPlatingStyles,
} from "@package/services/fountain-pens";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { CatalogCombobox, type ComboboxOption } from "@/components/ui/combobox";
import { Switch } from "@/components/ui/switch";
import type { CatalogOptions } from "@/lib/catalog-api";
import {
  nibComponentMaterialLabel,
  nibPlatingStyleLabel,
  useCatalogCopy,
} from "@/lib/catalog-copy";
import {
  availableOwnedNibs,
  type FountainPenItemDraft,
  fountainPenNibIsCompatible,
  includedNibModelId,
} from "./fountain-pen-collection";

/** Presents an optional canonical choice using the house combobox and visible label.
 * @param props - Localized label, available choices, and form-owned selection.
 * @returns Labeled canonical combobox.
 */
function OwnedChoiceField({
  label,
  items,
  value,
  onChange,
}: {
  /** Localized accessible label. */ label: string;
  /** Canonical or owned choices. */ items: ComboboxOption[];
  /** Selected canonical identity, absent until chosen. */ value:
    | string
    | number
    | null;
  /** Commits a choice without changing unrelated form fields.
   * @param value - Selected identity, or null when cleared.
   */ onChange: (value: string | number | null) => void;
}) {
  const t = useCatalogCopy();
  const selectedItem = items.find((item) => item.id === value);
  const selectedId = selectedItem?.id;
  const selectedName = selectedItem?.name;
  // Keep unrelated parent updates from resynchronizing an in-progress combobox search.
  const selected = useMemo(
    () =>
      selectedId !== undefined && selectedName !== undefined
        ? { id: selectedId, name: selectedName }
        : null,
    [selectedId, selectedName],
  );
  return (
    <div className="grid min-w-0 gap-2 text-sm font-medium">
      <span>{label}</span>
      <CatalogCombobox
        ariaLabel={label}
        items={items}
        value={selected}
        onValueChange={(item) => onChange(item?.id ?? null)}
        placeholder={label}
        removeLabel={t("web.action.close")}
      />
    </div>
  );
}

/** Edits a pen's explicit nib state while preserving its owned selection across section changes.
 * @param props - Catalog model, authorized owned nibs, and the parent's controlled draft.
 * @returns Optional finial, section, installed nib, and width/customization controls.
 */
export function FountainPenItemFields({
  product,
  products,
  options,
  value,
  onChange,
  ownedItems,
  ownerClerkId,
  currentPenId,
  onAddNib,
}: {
  /** Selected unnumbered fountain-pen family. */ product: CatalogProduct;
  /** Visible catalog models supplying nib widths and declared mounts. */ products: CatalogProduct[];
  /** Canonical lookup values. */ options: CatalogOptions;
  /** Parent-owned incomplete or complete item choices. */ value: FountainPenItemDraft;
  /** Commits only subtype choices.
   * @param value - Replacement subtype draft.
   */ onChange: (value: FountainPenItemDraft) => void;
  /** Authorized owned-item choices, including existing parent installations. */ ownedItems: UserCollectionItem[];
  /** Destination item's owner, absent while authentication is loading. */ ownerClerkId:
    | string
    | null
    | undefined;
  /** Current pen identifier during editing. */ currentPenId?: number;
  /** Opens independent owned-nib creation without committing the pen.
   * @returns Nothing.
   */ onAddNib?: () => void;
}) {
  const t = useCatalogCopy();
  const model = product.fountainPen;
  if (!model) return null;
  const includedId = includedNibModelId(product, value);
  const included = products.find((candidate) => candidate.id === includedId);
  const nibChoices = availableOwnedNibs(ownedItems, ownerClerkId, currentPenId);
  const ownedNibId =
    value.nib.mode === "owned" ? value.nib.ownedNibCollectionItemId : null;
  const selectedOwned = ownedItems.find(
    (item) => item.collectionItemId === ownedNibId,
  );
  const ownedModel = products.find(
    (candidate) => candidate.id === selectedOwned?.productId,
  );
  const requiresCustomization =
    value.nib.mode === "owned" &&
    selectedOwned &&
    !fountainPenNibIsCompatible(product, value, ownedModel);
  const modes = [
    ...(includedId !== null || value.nib.mode === "default"
      ? [{ id: "default", name: t("web.fountainPen.defaultNib") }]
      : []),
    { id: "owned", name: t("web.fountainPen.ownedNib") },
    { id: "none", name: t("web.fountainPen.noNib") },
  ];
  const mode = value.nib.mode;
  return (
    <>
      {model.finialOptions.length ? (
        <OwnedChoiceField
          label={t("web.fountainPen.finialProfile")}
          items={model.finialOptions.flatMap((option) =>
            option.id === undefined
              ? []
              : [{ id: option.id, name: option.name }],
          )}
          value={value.finialOptionId}
          onChange={(id) =>
            onChange({
              ...value,
              finialOptionId: id === null ? null : Number(id),
            })
          }
        />
      ) : null}
      <fieldset className="grid min-w-0 gap-4 border border-border p-4">
        <legend className="px-1 text-sm font-medium">
          {t("web.fountainPen.nibSetup")}
        </legend>
        {model.sectionOptions.length ? (
          <OwnedChoiceField
            label={t("web.fountainPen.fittedSection")}
            items={model.sectionOptions.flatMap((section) =>
              section.id === undefined
                ? []
                : [{ id: section.id, name: section.name }],
            )}
            value={value.sectionOptionId}
            onChange={(id) =>
              onChange({
                ...value,
                sectionOptionId: id === null ? null : Number(id),
                nib:
                  value.nib.mode === "owned"
                    ? { ...value.nib, customizationConfirmed: false }
                    : value.nib,
              })
            }
          />
        ) : null}
        <OwnedChoiceField
          label={t("web.fountainPen.installedNib")}
          items={modes}
          value={mode}
          onChange={(next) => {
            if (next === "default" && includedId !== null)
              onChange({
                ...value,
                nib: { mode: "default", defaultNibWidthId: null },
              });
            else if (next === "owned")
              onChange({
                ...value,
                nib: {
                  mode: "owned",
                  ownedNibCollectionItemId: null,
                  customizationConfirmed: false,
                },
              });
            else if (next === "none")
              onChange({ ...value, nib: { mode: "none" } });
          }}
        />
        {value.nib.mode === "default" ? (
          includedId === null ? (
            <p className="text-sm text-destructive" role="alert">
              {t(
                value.sectionOptionId === null && model.sectionOptions.length
                  ? "web.fountainPen.sectionRequired"
                  : "web.fountainPen.sectionWithoutNib",
              )}
            </p>
          ) : (
            <OwnedChoiceField
              label={t("web.nib.writingWidth")}
              items={(options.fountainPenOptions?.nibWidths ?? []).filter(
                (width) =>
                  included?.nib?.widthIds.includes(width.id) ||
                  (value.nib.mode === "default" &&
                    width.id === value.nib.defaultNibWidthId),
              )}
              value={value.nib.defaultNibWidthId}
              onChange={(id) =>
                onChange({
                  ...value,
                  nib: {
                    mode: "default",
                    defaultNibWidthId: id === null ? null : Number(id),
                  },
                })
              }
            />
          )
        ) : null}
        {value.nib.mode === "owned" ? (
          <>
            <OwnedChoiceField
              label={t("web.fountainPen.ownedNib")}
              items={nibChoices.map((item) => ({
                id: item.collectionItemId,
                name: item.displayName,
              }))}
              value={value.nib.ownedNibCollectionItemId}
              onChange={(id) =>
                onChange({
                  ...value,
                  nib: {
                    mode: "owned",
                    ownedNibCollectionItemId: id === null ? null : Number(id),
                    customizationConfirmed: false,
                  },
                })
              }
            />
            {onAddNib ? (
              <Button type="button" variant="outline" onClick={onAddNib}>
                {t("web.fountainPen.addNib")}
              </Button>
            ) : null}
            {value.nib.ownedNibCollectionItemId !== null &&
            !nibChoices.some((item) => item.collectionItemId === ownedNibId) ? (
              <p role="alert" className="text-sm text-destructive">
                {t("web.fountainPen.unavailableNib")}
              </p>
            ) : null}
            {requiresCustomization ? (
              <>
                <p className="text-sm text-muted-foreground">
                  {t("web.fountainPen.customizationHelp")}
                </p>
                <Switch
                  label={t("web.fountainPen.confirmCustomization")}
                  checked={value.nib.customizationConfirmed}
                  onCheckedChange={(checked) => {
                    if (value.nib.mode === "owned")
                      onChange({
                        ...value,
                        nib: { ...value.nib, customizationConfirmed: checked },
                      });
                  }}
                />
              </>
            ) : null}
          </>
        ) : null}
      </fieldset>
    </>
  );
}

/** Edits owned width and component snapshots independently of the material-specific catalog model.
 * @param props - Selected model, lookups, and controlled owned values.
 * @returns Width and generic feed/housing controls.
 */
export function NibItemFields({
  product,
  options,
  value,
  onChange,
}: {
  /** Fixed-material catalog model. */ product: CatalogProduct;
  /** Canonical width choices. */ options: CatalogOptions;
  /** Owned nib component snapshot. */ value: NibItemDetails;
  /** Commits owned choices only.
   * @param value - Replacement owned snapshot.
   */ onChange: (value: NibItemDetails) => void;
}) {
  const t = useCatalogCopy();
  return (
    <>
      <OwnedChoiceField
        label={t("web.nib.writingWidth")}
        items={(options.fountainPenOptions?.nibWidths ?? []).filter(
          (width) =>
            product.nib?.widthIds.includes(width.id) ||
            width.id === value.widthId,
        )}
        value={value.widthId}
        onChange={(id) =>
          onChange({ ...value, widthId: id === null ? null : Number(id) })
        }
      />
      <fieldset className="grid min-w-0 gap-4 border border-border p-4">
        <legend className="px-1 text-sm font-medium">
          {t("web.nib.feedAndHousing")}
        </legend>
        {(["feedMaterial", "housingMaterial"] as const).map((field) => (
          <OwnedChoiceField
            key={field}
            label={t(`web.nib.${field}`)}
            items={nibComponentMaterials.map((id) => ({
              id,
              name: nibComponentMaterialLabel(t, id),
            }))}
            value={value[field]}
            onChange={(id) => {
              const material = nibComponentMaterials.find(
                (candidate) => candidate === id,
              );
              if (material) onChange({ ...value, [field]: material });
            }}
          />
        ))}
      </fieldset>
    </>
  );
}

/** Selects actual plating inside the shared Appearance area without changing base metal or model offers.
 * @param props - Model offerings, canonical metals, and the owned coating snapshot.
 * @returns Unplated/full/partial/two-tone coating controls.
 */
export function OwnedNibPlatingFields({
  product,
  options,
  value,
  onChange,
}: {
  /** Material-specific source model. */ product: CatalogProduct;
  /** Canonical plating-metal references. */ options: CatalogOptions;
  /** Actual coating snapshot. */ value: NibItemDetails;
  /** Commits an actual coating change.
   * @param value - Replacement owned snapshot.
   */ onChange: (value: NibItemDetails) => void;
}) {
  const t = useCatalogCopy();
  const metals = (options.fountainPenOptions?.platingMetals ?? []).filter(
    (metal) =>
      product.nib?.platingMetalIds.includes(metal.id) ||
      [
        value.coatingMetalId,
        value.bodyCoatingMetalId,
        value.tinesCoatingMetalId,
      ].includes(metal.id),
  );
  return (
    <fieldset className="grid min-w-0 gap-4 border border-border p-4">
      <legend className="px-1 text-sm font-medium">
        {t("web.nib.plating")}
      </legend>
      <OwnedChoiceField
        label={t("web.nib.platingStyle")}
        items={nibPlatingStyles
          .filter(
            (style) =>
              product.nib?.platingStyles.includes(style) ||
              style === value.platingStyle,
          )
          .map((id) => ({ id, name: nibPlatingStyleLabel(t, id) }))}
        value={value.platingStyle}
        onChange={(style) => {
          const selectedStyle = nibPlatingStyles.find(
            (candidate) => candidate === style,
          );
          if (!selectedStyle) return;
          onChange({
            ...value,
            platingStyle: selectedStyle,
            coatingMetalId:
              style === "full" && metals.length === 1
                ? (metals[0]?.id ?? null)
                : null,
            bodyCoatingMetalId: null,
            tinesCoatingMetalId: null,
          });
        }}
      />
      {value.platingStyle === "full" ? (
        <OwnedChoiceField
          label={t("web.nib.platingMetal")}
          items={metals}
          value={value.coatingMetalId}
          onChange={(id) =>
            onChange({
              ...value,
              coatingMetalId: id === null ? null : Number(id),
            })
          }
        />
      ) : value.platingStyle !== "unplated" ? (
        <>
          {(["bodyCoatingMetalId", "tinesCoatingMetalId"] as const).map(
            (field) => (
              <OwnedChoiceField
                key={field}
                label={t(
                  field === "bodyCoatingMetalId"
                    ? "web.nib.bodyCoating"
                    : "web.nib.tinesCoating",
                )}
                items={[
                  { id: "natural", name: t("web.nib.natural") },
                  ...metals,
                ]}
                value={value[field] ?? "natural"}
                onChange={(id) =>
                  onChange({
                    ...value,
                    [field]:
                      id === null || id === "natural" ? null : Number(id),
                  })
                }
              />
            ),
          )}
        </>
      ) : null}
    </fieldset>
  );
}
