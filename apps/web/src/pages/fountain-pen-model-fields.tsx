import type { FountainPenDetails, NibDetails } from "@package/services";
import {
  fountainPenSectionSchema,
  nibComponentMaterials,
  nibPlatingStyles,
} from "@package/services/fountain-pens";
import { translationKeys } from "@pocket-trash/localizations";
import { useForm, useStore } from "@tanstack/react-form";
import React from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import {
  CatalogCombobox,
  CatalogMultiCombobox,
  type ComboboxOption,
} from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/use-browser-layout";
import type { CatalogOptions } from "@/lib/catalog-api";
import { useCatalogCopy } from "@/lib/catalog-copy";

/** Localization keys known by the installed copy package. */
const knownKeys: ReadonlySet<string> = new Set(translationKeys);

/** Canonical reference lists shared by model forms and read-only details. */
export type FountainPenOptions = NonNullable<
  CatalogOptions["fountainPenOptions"]
>;

/**
 * Resolves registered terminology and filling-mechanism labels for the active locale.
 * @param options - Server-owned canonical references.
 * @param t - Active-locale formatter.
 * @returns Localized reference lists with their original identities.
 */
export function fountainPenReferenceLabels(
  options: FountainPenOptions | undefined,
  t: ReturnType<typeof useCatalogCopy>,
) {
  return {
    ...options,
    concepts: (options?.concepts ?? []).map((concept) => ({
      ...concept,
      name: knownKeys.has(concept.canonicalLabelKey)
        ? t(concept.canonicalLabelKey)
        : concept.canonicalLabelFallback,
    })),
    fillingMechanisms: (options?.fillingMechanisms ?? []).map((mechanism) => ({
      ...mechanism,
      name: knownKeys.has(
        `catalog.fountainPenFillingMechanisms.${mechanism.slug.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())}`,
      )
        ? t(
            `catalog.fountainPenFillingMechanisms.${mechanism.slug.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())}`,
          )
        : mechanism.name,
    })),
  };
}

/**
 * Renders a model reference field with the house label and single/multiple selection controls.
 * @param props - Localized label, canonical choices, and controlled selection.
 * @returns The labeled combobox field.
 */
function ModelReferenceField({
  label,
  items,
  value,
  onChange,
  multiple = false,
  addLabel,
  requiredSelection = false,
  portalContainer,
}: {
  /** Localized field label. */ label: string;
  /** Canonical choices. */ items: ComboboxOption[];
  /** Selected canonical identities. */ value: Array<number | string>;
  /** Reports complete selections.
   * @param ids - Canonical identities selected by the author.
   */ onChange: (ids: Array<number | string>) => void;
  /** Whether more than one choice is allowed. */ multiple?: boolean;
  /** Optional action that focuses and opens the existing option picker. */ addLabel?: string;
  /** Whether clearing search must preserve the selection until an option is chosen. */ requiredSelection?: boolean;
  /** Native modal owning the popup. */ portalContainer?: React.RefObject<HTMLElement | null>;
}) {
  const t = useCatalogCopy();
  const control = React.useRef<HTMLDivElement>(null);
  const selectedItem = items.find(({ id }) => value.includes(id));
  const selectedId = selectedItem?.id;
  const selectedName = selectedItem?.name;
  // Base UI resynchronizes search when the selected object identity changes.
  const selected = React.useMemo(
    () =>
      selectedId !== undefined && selectedName !== undefined
        ? { id: selectedId, name: selectedName }
        : null,
    [selectedId, selectedName],
  );
  return (
    <div ref={control} className="grid min-w-0 gap-2 text-sm font-medium">
      <span>{label}</span>
      {multiple ? (
        <CatalogMultiCombobox
          ariaLabel={label}
          items={items}
          value={items.filter(({ id }) => value.includes(id))}
          onValueChange={(selected) => onChange(selected.map(({ id }) => id))}
          placeholder={label}
          removeLabel={(name) => t("web.action.removeSelection", { name })}
          portalContainer={portalContainer}
        />
      ) : (
        <CatalogCombobox
          ariaLabel={label}
          items={items}
          value={selected}
          onValueChange={(selected, details) => {
            if (
              !selected &&
              requiredSelection &&
              details?.reason === "input-clear"
            ) {
              details.cancel();
              return;
            }
            onChange(selected ? [selected.id] : []);
          }}
          placeholder={t("web.slider.magnet.state.unknown")}
          portalContainer={portalContainer}
        />
      )}
      {addLabel ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            const input = control.current?.querySelector<HTMLInputElement>(
              'input[role="combobox"]',
            );
            input?.focus();
            control.current
              ?.querySelector<HTMLButtonElement>(
                'button[aria-haspopup="listbox"]',
              )
              ?.click();
          }}
        >
          {addLabel}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Lists explicit nib models without deriving fit from a nominal size family.
 * @param options - Current catalog product choices.
 * @returns Selectable nib identities and names.
 */
function nibModels(options: CatalogOptions) {
  return options.relationshipProducts.filter(
    ({ productTypeSlug }) => productTypeSlug === "nib",
  );
}

/**
 * Edits filling, nib options, body classifications, and independent nullable capabilities.
 * @param props - Controlled fountain-pen facts and shared catalog choices.
 * @returns Fountain-pen specification fieldsets.
 */
export function FountainPenModelFields({
  value,
  onChange,
  options,
}: {
  /** Complete model facts. */ value: FountainPenDetails;
  /** Commits an authored model change.
   * @param value - Complete replacement model facts.
   */ onChange: (value: FountainPenDetails) => void;
  /** Current canonical options. */ options: CatalogOptions;
}) {
  const t = useCatalogCopy();
  const refs = fountainPenReferenceLabels(options.fountainPenOptions, t);
  const models = nibModels(options);
  const cc = refs.fillingMechanisms.some(
    ({ id, slug }) =>
      value.fillingMechanismIds.includes(id) && slug === "cartridge-converter",
  );
  const lengths = ["short", "long", "short-and-long"] as const;
  const answers = [
    { id: "unknown", name: t("web.slider.magnet.state.unknown") },
    { id: "yes", name: t("web.pens.interchangeableParts.yes") },
    { id: "no", name: t("web.pens.interchangeableParts.no") },
  ];
  return (
    <>
      <fieldset className="grid min-w-0 gap-4 border border-border p-4">
        <legend className="px-1 text-sm font-medium">
          {t("web.fountainPen.fillingAndFit")}
        </legend>
        <ModelReferenceField
          label={t("web.fountainPen.fillingMechanisms")}
          items={refs.fillingMechanisms}
          multiple
          value={value.fillingMechanismIds}
          onChange={(ids) => {
            const fillingMechanismIds = ids.map(Number);
            const supportsCc = refs.fillingMechanisms.some(
              ({ id, slug }) =>
                fillingMechanismIds.includes(id) &&
                slug === "cartridge-converter",
            );
            onChange({
              ...value,
              fillingMechanismIds,
              connectorFamilyId: supportsCc ? value.connectorFamilyId : null,
              cartridgeConverterLength: supportsCc
                ? value.cartridgeConverterLength
                : null,
            });
          }}
        />
        {cc ? (
          <>
            <ModelReferenceField
              label={t("web.fountainPen.connectorFamily")}
              items={refs.connectorFamilies ?? []}
              value={
                value.connectorFamilyId === null
                  ? []
                  : [value.connectorFamilyId]
              }
              onChange={(ids) =>
                onChange({
                  ...value,
                  connectorFamilyId: ids.length ? Number(ids[0]) : null,
                })
              }
            />
            <ModelReferenceField
              label={t("web.fountainPen.cartridgeConverterLength")}
              items={lengths.map((id) => ({
                id,
                name: t(
                  `web.fountainPen.options.length.${id === "short-and-long" ? "shortAndLong" : id}`,
                ),
              }))}
              value={
                value.cartridgeConverterLength
                  ? [value.cartridgeConverterLength]
                  : []
              }
              onChange={(ids) =>
                onChange({
                  ...value,
                  cartridgeConverterLength:
                    lengths.find((length) => length === ids[0]) ?? null,
                })
              }
            />
          </>
        ) : null}
      </fieldset>
      <fieldset className="grid min-w-0 gap-4 border border-border p-4">
        <legend className="px-1 text-sm font-medium">
          {t("web.fountainPen.nibAndSectionOptions")}
        </legend>
        <ModelReferenceField
          label={t("web.fountainPen.nibConstruction")}
          items={refs.concepts.filter(
            ({ namespace }) => namespace === "fountain-pen-nib-construction",
          )}
          value={
            value.nibConstructionId === null ? [] : [value.nibConstructionId]
          }
          onChange={(ids) =>
            onChange({
              ...value,
              nibConstructionId: ids.length ? Number(ids[0]) : null,
            })
          }
        />
        <ModelReferenceField
          label={t("web.fountainPen.compatibleNibModels")}
          addLabel={t("web.fountainPen.addNibOption")}
          items={models}
          multiple
          value={value.compatibleNibProductIds}
          onChange={(ids) =>
            onChange({ ...value, compatibleNibProductIds: ids.map(Number) })
          }
        />
        <ModelReferenceField
          label={t("web.fountainPen.defaultNibModel")}
          requiredSelection
          items={[
            { id: "none", name: t("web.fountainPen.noIncludedNib") },
            ...models,
          ]}
          value={[value.defaultNibProductId ?? "none"]}
          onChange={(ids) =>
            onChange({
              ...value,
              defaultNibProductId:
                ids.length && ids[0] !== "none" ? Number(ids[0]) : null,
            })
          }
        />
        <SectionOptionsEditor
          value={value.sectionOptions}
          options={options}
          onChange={(sectionOptions) => onChange({ ...value, sectionOptions })}
        />
      </fieldset>
      <fieldset className="grid min-w-0 gap-4 border border-border p-4">
        <legend className="px-1 text-sm font-medium">
          {t("web.fountainPen.bodyAndCapabilities")}
        </legend>
        {(
          [
            [
              "bodySilhouetteId",
              "bodySilhouette",
              "fountain-pen-body-silhouette",
            ],
            ["crossSectionId", "crossSection", "fountain-pen-cross-section"],
            ["formFactorId", "formFactor", "fountain-pen-form-factor"],
            ["capClosureId", "capClosure", "fountain-pen-cap-closure"],
            ["nibDeploymentId", "nibDeployment", "fountain-pen-nib-deployment"],
          ] as const
        ).map(([field, label, namespace]) => (
          <ModelReferenceField
            key={field}
            label={t(`web.fountainPen.${label}`)}
            items={refs.concepts.filter(
              (concept) => concept.namespace === namespace,
            )}
            value={value[field] === null ? [] : [value[field]]}
            onChange={(ids) =>
              onChange({
                ...value,
                [field]: ids.length ? Number(ids[0]) : null,
              })
            }
          />
        ))}
        <label className="grid gap-2 text-sm font-medium">
          {t("web.fountainPen.facetCount")}
          <Input
            type="number"
            min={3}
            max={100}
            value={value.facetCount ?? ""}
            onChange={(event) =>
              onChange({
                ...value,
                facetCount:
                  event.target.value === "" ? null : Number(event.target.value),
              })
            }
          />
        </label>
        <div className="grid gap-3">
          <h2 className="text-sm font-medium">
            {t("web.fountainPen.finialProfiles")}
          </h2>
          {value.finialOptions.map((option, index) => (
            <div
              key={index}
              className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto]"
            >
              <Input
                aria-label={t("web.fountainPen.finialProfile")}
                maxLength={200}
                value={option.name}
                onChange={(event) =>
                  onChange({
                    ...value,
                    finialOptions: value.finialOptions.map((current, i) =>
                      i === index
                        ? { ...current, name: event.target.value }
                        : current,
                    ),
                  })
                }
              />
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  onChange({
                    ...value,
                    finialOptions: value.finialOptions.filter(
                      (_, i) => i !== index,
                    ),
                  })
                }
              >
                {t("web.fountainPen.removeFinialProfile")}
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            disabled={value.finialOptions.length >= 100}
            onClick={() =>
              onChange({
                ...value,
                finialOptions: [...value.finialOptions, { name: "" }],
              })
            }
          >
            {t("web.fountainPen.addFinialProfile")}
          </Button>
        </div>
        {(
          [
            "postable",
            "ownerReplaceableNib",
            "hasClip",
            "hasInkWindow",
          ] as const
        ).map((field) => (
          <ModelReferenceField
            key={field}
            label={t(`web.fountainPen.${field}`)}
            requiredSelection
            items={answers}
            value={[
              value[field] === null ? "unknown" : value[field] ? "yes" : "no",
            ]}
            onChange={(ids) =>
              onChange({
                ...value,
                [field]:
                  ids[0] === "yes" ? true : ids[0] === "no" ? false : null,
              })
            }
          />
        ))}
        <p className="text-xs text-muted-foreground">
          {t("web.fountainPen.postableHelp")}
        </p>
        <label className="grid gap-2 text-sm font-medium">
          {t("web.fountainPen.capabilityNotes")}
          <Input
            maxLength={5000}
            value={value.capabilityNotes ?? ""}
            onChange={(event) =>
              onChange({
                ...value,
                capabilityNotes: event.target.value || null,
              })
            }
          />
        </label>
      </fieldset>
    </>
  );
}

/**
 * Edits a model-owned grip section in the existing desktop-dialog/mobile-sheet pattern.
 * @param props - Controlled section rows and canonical mount/nib choices.
 * @returns Grip-section summaries and a focused editor preserving canceled drafts.
 */
function SectionOptionsEditor({
  value,
  onChange,
  options,
}: {
  /** Model-owned sections. */ value: FountainPenDetails["sectionOptions"];
  /** Commits the complete section list.
   * @param value - Complete replacement section list.
   */ onChange: (value: FountainPenDetails["sectionOptions"]) => void;
  /** Canonical choices. */ options: CatalogOptions;
}) {
  const t = useCatalogCopy();
  const desktop = useMediaQuery("(min-width: 640px)");
  const modal = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();
  const helpId = React.useId();
  const [session, dispatch] = React.useReducer(
    (
      state: {
        /** Whether the focused editor is visible. */
        open: boolean;
        /** Existing section position, or null for a new section. */
        index: number | null;
        /** Stable initial fields for the active editing session. */
        initial: FountainPenDetails["sectionOptions"][number];
      },
      event:
        | {
            /** Starts an editing session. */
            type: "opened";
            /** Existing section position. */
            index: number | null;
            /** Complete initial fields for this session. */
            initial: FountainPenDetails["sectionOptions"][number];
          }
        | { /** Dismisses the editing session. */ type: "closed" },
    ) =>
      event.type === "opened"
        ? { open: true, index: event.index, initial: event.initial }
        : { ...state, open: false },
    {
      open: false,
      index: null,
      initial: {
        name: "",
        mountId: null,
        defaultNibProductId: null,
        compatibleNibProductIds: [],
      },
    },
  );
  const form = useForm({
    defaultValues: session.initial,
    validators: {
      /**
       * Checks authored section fields while editing.
       * @param context - Current section draft.
       * @returns Localized feedback for an invalid section.
       */
      onChange: ({ value }) =>
        fountainPenSectionSchema.safeParse(value).success
          ? undefined
          : t("web.catalog.error.form"),
      /**
       * Rejects incomplete sections before modifying the parent draft.
       * @param context - Current section draft.
       * @returns Localized feedback for an invalid section.
       */
      onSubmit: ({ value }) =>
        fountainPenSectionSchema.safeParse(value).success
          ? undefined
          : t("web.catalog.error.form"),
    },
    /**
     * Commits a validated section while preserving its server identity.
     * @param context - Validated section draft.
     */
    onSubmit: ({ value: section }) => {
      const saved = fountainPenSectionSchema.parse(section);
      onChange(
        session.index === null
          ? [...value, saved]
          : value.map((current, index) =>
              index === session.index ? saved : current,
            ),
      );
      dispatch({ type: "closed" });
    },
  });
  const draft = useStore(form.store, (state) => state.values);
  const valid = useStore(form.store, (state) => state.canSubmit);
  const mounts = options.fountainPenOptions?.nibMounts ?? [];
  const models = nibModels(options);
  /**
   * Initializes the section form without changing the parent until Save.
   * @param index - Existing section position, or null for a new section.
   */
  const open = (index: number | null) => {
    const initial =
      index === null
        ? {
            name: "",
            mountId: null,
            defaultNibProductId: null,
            compatibleNibProductIds: [],
          }
        : value[index];
    if (!initial) return;
    const draft = structuredClone(initial);
    form.reset(draft);
    dispatch({ type: "opened", index, initial: draft });
  };
  /**
   * Opens the committed native modal and restores the invoking control on dismissal.
   * @param node - Mounted dialog.
   * @returns Dialog cleanup.
   */
  const bindDialog = React.useCallback((node: HTMLDialogElement | null) => {
    if (!node) return;
    modal.current = node;
    const trigger = document.activeElement;
    node.showModal();
    return () => {
      node.close();
      modal.current = null;
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus();
    };
  }, []);
  const body = (
    <div className="grid min-h-0 gap-4 overflow-y-auto p-6">
      <p id={helpId} className="text-sm text-muted-foreground">
        {t("web.fountainPen.sectionOptionsHelp")}
      </p>
      <label className="grid gap-2 text-sm font-medium">
        {t("web.fountainPen.sectionName")}
        <Input
          required
          maxLength={200}
          value={draft.name}
          onChange={(event) => form.setFieldValue("name", event.target.value)}
        />
      </label>
      <ModelReferenceField
        label={t("web.nib.mountingInterface")}
        items={mounts}
        value={draft.mountId === null ? [] : [draft.mountId]}
        onChange={(ids) =>
          form.setFieldValue("mountId", ids.length ? Number(ids[0]) : null)
        }
        portalContainer={desktop ? modal : undefined}
      />
      <ModelReferenceField
        label={t("web.fountainPen.includedNib")}
        requiredSelection
        items={[
          { id: "none", name: t("web.fountainPen.noIncludedNib") },
          ...models,
        ]}
        value={[draft.defaultNibProductId ?? "none"]}
        onChange={(ids) =>
          form.setFieldValue(
            "defaultNibProductId",
            ids.length && ids[0] !== "none" ? Number(ids[0]) : null,
          )
        }
        portalContainer={desktop ? modal : undefined}
      />
      <ModelReferenceField
        label={t("web.fountainPen.compatibleNibModels")}
        items={models}
        multiple
        value={draft.compatibleNibProductIds}
        onChange={(ids) =>
          form.setFieldValue("compatibleNibProductIds", ids.map(Number))
        }
        portalContainer={desktop ? modal : undefined}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => dispatch({ type: "closed" })}
        >
          {t("action.cancel")}
        </Button>
        <Button
          type="button"
          disabled={!valid || !draft.name.trim()}
          onClick={() => void form.handleSubmit()}
        >
          {t("action.save")}
        </Button>
      </div>
    </div>
  );
  return (
    <div className="grid min-w-0 gap-3">
      <h2 className="text-sm font-semibold">
        {t("web.fountainPen.sectionOptions")}
      </h2>
      <p className="text-xs text-muted-foreground">
        {t("web.fountainPen.sectionOptionsHelp")}
      </p>
      {value.map((section, index) => (
        <div
          key={index}
          className="grid min-w-0 gap-3 border border-border p-4 text-sm"
        >
          <h3 className="font-medium wrap-anywhere">{section.name}</h3>
          <p>
            {mounts.find(({ id }) => id === section.mountId)?.name ??
              t("web.slider.magnet.state.unknown")}
          </p>
          <p>
            {section.defaultNibProductId === null
              ? t("web.fountainPen.noIncludedNib")
              : (models.find(({ id }) => id === section.defaultNibProductId)
                  ?.name ?? t("web.slider.magnet.state.unknown"))}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => open(index)}>
              {t("web.fountainPen.editSection")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => onChange(value.filter((_, i) => i !== index))}
            >
              {t("web.fountainPen.removeSection")}
            </Button>
          </div>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        disabled={value.length >= 100}
        onClick={() => open(null)}
      >
        {t("web.fountainPen.addSection")}
      </Button>
      {desktop ? (
        session.open && typeof document !== "undefined" ? (
          createPortal(
            <dialog
              aria-labelledby={titleId}
              aria-describedby={helpId}
              ref={bindDialog}
              onCancel={(event) => {
                event.preventDefault();
                dispatch({ type: "closed" });
              }}
              className="m-auto max-h-[85dvh] w-[min(40rem,calc(100%-2rem))] flex-col border border-border bg-card p-0 text-card-foreground shadow-lg backdrop:bg-black/55 open:flex"
            >
              <h2
                id={titleId}
                className="border-b border-border px-6 py-4 text-lg font-semibold"
              >
                {t(
                  session.index === null
                    ? "web.fountainPen.addSection"
                    : "web.fountainPen.editSection",
                )}
              </h2>
              {body}
            </dialog>,
            document.body,
          )
        ) : null
      ) : (
        <Sheet
          open={session.open}
          onOpenChange={(open) => {
            if (!open) dispatch({ type: "closed" });
          }}
        >
          <SheetContent aria-describedby={helpId}>
            <SheetHeader>
              <SheetTitle>
                {t(
                  session.index === null
                    ? "web.fountainPen.addSection"
                    : "web.fountainPen.editSection",
                )}
              </SheetTitle>
            </SheetHeader>
            {body}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

/**
 * Edits canonical nib codes, explicit mounts, writing-width offerings, and generic defaults.
 * @param props - Controlled material-specific nib facts and references.
 * @returns Nib specification and default-material fieldsets.
 */
export function NibModelFields({
  value,
  onChange,
  options,
}: {
  /** Complete nib facts. */ value: NibDetails;
  /** Commits an authored nib change.
   * @param value - Complete replacement nib facts.
   */ onChange: (value: NibDetails) => void;
  /** Current canonical options. */ options: CatalogOptions;
}) {
  const t = useCatalogCopy();
  const refs = fountainPenReferenceLabels(options.fountainPenOptions, t);
  return (
    <>
      <fieldset className="grid min-w-0 gap-4 border border-border p-4">
        <legend className="px-1 text-sm font-medium">
          {t("web.nib.specification")}
        </legend>
        <ModelReferenceField
          label={t("web.nib.form")}
          requiredSelection
          items={[
            { id: "standard", name: t("web.nib.standard") },
            { id: "complete-unit", name: t("web.nib.completeUnit") },
          ]}
          value={[value.form]}
          onChange={(ids) =>
            onChange({
              ...value,
              form: ids[0] === "complete-unit" ? "complete-unit" : "standard",
            })
          }
        />
        <label className="grid gap-2 text-sm font-medium">
          {t("web.nib.manufacturerSizeCode")}
          <Input
            required
            maxLength={200}
            value={value.manufacturerSizeCode}
            onChange={(event) =>
              onChange({ ...value, manufacturerSizeCode: event.target.value })
            }
          />
        </label>
        <ModelReferenceField
          label={t("web.nib.sizeFamily")}
          items={refs.concepts.filter(
            ({ namespace }) => namespace === "nib-size-family",
          )}
          value={value.sizeFamilyId === null ? [] : [value.sizeFamilyId]}
          onChange={(ids) =>
            onChange({
              ...value,
              sizeFamilyId: ids.length ? Number(ids[0]) : null,
            })
          }
        />
        <ModelReferenceField
          label={t("web.nib.mountingInterface")}
          items={refs.nibMounts ?? []}
          multiple
          value={value.mountIds}
          onChange={(ids) => onChange({ ...value, mountIds: ids.map(Number) })}
        />
        <p className="text-xs text-muted-foreground">
          {t("web.nib.mountHelp")}
        </p>
        <ModelReferenceField
          label={t("web.nib.offeredWidths")}
          items={refs.nibWidths ?? []}
          multiple
          value={value.widthIds}
          onChange={(ids) => onChange({ ...value, widthIds: ids.map(Number) })}
        />
        <p className="text-xs text-muted-foreground">
          {t("web.nib.widthHelp")}
        </p>
      </fieldset>
      <fieldset className="grid min-w-0 gap-4 border border-border p-4">
        <legend className="px-1 text-sm font-medium">
          {t("web.nib.defaultFeedAndHousing")}
        </legend>
        {(["defaultFeedMaterial", "defaultHousingMaterial"] as const).map(
          (field) => (
            <ModelReferenceField
              key={field}
              label={t(`web.nib.${field}`)}
              requiredSelection
              items={nibComponentMaterials.map((id) => ({
                id,
                name: t(
                  id === "unknown"
                    ? "web.slider.magnet.state.unknown"
                    : id === "other"
                      ? "web.trends.other"
                      : `web.nib.componentMaterials.${id}`,
                ),
              }))}
              value={[value[field]]}
              onChange={(ids) =>
                onChange({
                  ...value,
                  [field]:
                    nibComponentMaterials.find(
                      (material) => material === ids[0],
                    ) ?? "unknown",
                })
              }
            />
          ),
        )}
      </fieldset>
    </>
  );
}

/**
 * Edits plating offerings independently of base material and surface finish.
 * @param props - Controlled nib offerings and coating-metal references.
 * @returns The plating subsection for Appearance.
 */
export function NibPlatingFields({
  value,
  onChange,
  options,
}: {
  /** Complete nib facts. */ value: NibDetails;
  /** Commits an authored nib change.
   * @param value - Complete replacement nib facts.
   */ onChange: (value: NibDetails) => void;
  /** Current canonical options. */ options: CatalogOptions;
}) {
  const t = useCatalogCopy();
  return (
    <fieldset className="grid min-w-0 gap-4 border border-border p-4">
      <legend className="px-1 text-sm font-medium">
        {t("web.nib.plating")}
      </legend>
      <ModelReferenceField
        label={t("web.nib.offeredPlatingStyles")}
        items={nibPlatingStyles.map((id) => ({
          id,
          name: t(
            `web.nib.styles.${id === "two-tone" ? "twoTone" : id === "reverse-two-tone" ? "reverseTwoTone" : id}`,
          ),
        }))}
        multiple
        value={value.platingStyles}
        onChange={(ids) =>
          onChange({
            ...value,
            platingStyles: nibPlatingStyles.filter((style) =>
              ids.includes(style),
            ),
          })
        }
      />
      <ModelReferenceField
        label={t("web.nib.offeredPlatingMetals")}
        items={options.fountainPenOptions?.platingMetals ?? []}
        multiple
        value={value.platingMetalIds}
        onChange={(ids) =>
          onChange({ ...value, platingMetalIds: ids.map(Number) })
        }
      />
      <p className="text-xs text-muted-foreground">
        {t("web.nib.platingHelp")}
      </p>
    </fieldset>
  );
}
