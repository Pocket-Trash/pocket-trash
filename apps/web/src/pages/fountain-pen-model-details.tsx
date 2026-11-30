import type { CatalogProduct } from "@package/services";
import { Link } from "@tanstack/react-router";
import { useCatalogCopy } from "@/lib/catalog-copy";
import {
  type FountainPenOptions,
  fountainPenReferenceLabels,
} from "./fountain-pen-model-fields";

/** Visible nib identities needed to explain explicit model and section compatibility. */
export type NibModelChoice = Pick<CatalogProduct, "id" | "name" | "slug">;

/**
 * Explains authored model choices without inferring compatibility from nominal nib sizes.
 * @param props - Catalog model and public reference labels.
 * @returns The fountain-pen or nib specification section, when present.
 */
export function FountainPenModelDetails({
  product,
  options,
  nibModels = [],
}: {
  /** Current catalog model. */ product: CatalogProduct;
  /** Canonical reference lists. */ options?: FountainPenOptions;
  /** Visible nib models used in explicit relationships. */ nibModels?: NibModelChoice[];
}) {
  const t = useCatalogCopy();
  const refs = fountainPenReferenceLabels(options, t);
  const pen = product.fountainPen;
  const nib = product.nib;
  if (!pen && !nib) return null;
  const unknown = t("web.slider.magnet.state.unknown");
  /**
   * Resolves one canonical identity without guessing missing reference facts.
   * @param items - Reference labels.
   * @param id - Selected identity, or unknown.
   * @returns The public reference label, or Unknown.
   */
  const name = (
    items:
      | Array<{
          /** Canonical reference identity. */
          id: number;
          /** Public label. */
          name: string;
        }>
      | undefined,
    id: number | null,
  ) => items?.find((item) => item.id === id)?.name ?? unknown;
  /**
   * Links only visible explicitly selected nib models.
   * @param ids - Explicit nib model identities.
   * @returns Model links or an unknown value.
   */
  const models = (ids: number[]) =>
    ids.length ? (
      <ul className="grid gap-1">
        {ids.map((id) => {
          const model = nibModels.find((model) => model.id === id);
          return (
            <li key={id}>
              {model ? (
                <Link
                  className="underline underline-offset-4"
                  to="/products/$productTypeSlug/$productSlug"
                  params={{ productTypeSlug: "nib", productSlug: model.slug }}
                >
                  {model.name}
                </Link>
              ) : (
                unknown
              )}
            </li>
          );
        })}
      </ul>
    ) : (
      unknown
    );
  /**
   * Formats generic feed/housing defaults without asserting physical fit.
   * @param material - Canonical generic component material.
   * @returns Localized component material.
   */
  const componentMaterial = (material: string) =>
    t(
      material === "unknown"
        ? "web.slider.magnet.state.unknown"
        : material === "other"
          ? "web.trends.other"
          : `web.nib.componentMaterials.${material}`,
    );
  const details: Array<[string, React.ReactNode]> = [];
  if (pen) {
    details.push([
      "web.fountainPen.fillingMechanisms",
      pen.fillingMechanismIds
        .map((id) => name(refs.fillingMechanisms, id))
        .join(", ") || unknown,
    ]);
    const cc = refs.fillingMechanisms.some(
      ({ id, slug }) =>
        pen.fillingMechanismIds.includes(id) && slug === "cartridge-converter",
    );
    if (cc)
      details.push(
        [
          "web.fountainPen.connectorFamily",
          name(refs.connectorFamilies, pen.connectorFamilyId),
        ],
        [
          "web.fountainPen.cartridgeConverterLength",
          pen.cartridgeConverterLength
            ? t(
                `web.fountainPen.options.length.${pen.cartridgeConverterLength === "short-and-long" ? "shortAndLong" : pen.cartridgeConverterLength}`,
              )
            : unknown,
        ],
      );
    for (const [field, label] of [
      ["nibConstructionId", "nibConstruction"],
      ["bodySilhouetteId", "bodySilhouette"],
      ["crossSectionId", "crossSection"],
      ["formFactorId", "formFactor"],
      ["capClosureId", "capClosure"],
      ["nibDeploymentId", "nibDeployment"],
    ] as const)
      details.push([
        `web.fountainPen.${label}`,
        name(refs.concepts, pen[field]),
      ]);
    if (pen.facetCount !== null)
      details.push(["web.fountainPen.facetCount", pen.facetCount]);
    for (const field of [
      "postable",
      "ownerReplaceableNib",
      "hasClip",
      "hasInkWindow",
    ] as const)
      details.push([
        `web.fountainPen.${field}`,
        pen[field] === null
          ? unknown
          : t(
              pen[field]
                ? "web.pens.interchangeableParts.yes"
                : "web.pens.interchangeableParts.no",
            ),
      ]);
    if (pen.capabilityNotes)
      details.push(["web.fountainPen.capabilityNotes", pen.capabilityNotes]);
    details.push(
      [
        "web.fountainPen.compatibleNibModels",
        models(pen.compatibleNibProductIds),
      ],
      [
        "web.fountainPen.defaultNibModel",
        pen.defaultNibProductId === null
          ? t("web.fountainPen.noIncludedNib")
          : models([pen.defaultNibProductId]),
      ],
    );
    if (pen.finialOptions.length)
      details.push([
        "web.fountainPen.finialProfiles",
        pen.finialOptions.map(({ name }) => name).join(", "),
      ]);
  }
  if (nib) {
    details.push(
      [
        "web.nib.form",
        t(
          nib.form === "standard" ? "web.nib.standard" : "web.nib.completeUnit",
        ),
      ],
      ["web.nib.manufacturerSizeCode", nib.manufacturerSizeCode],
      ["web.nib.sizeFamily", name(refs.concepts, nib.sizeFamilyId)],
      [
        "web.nib.mountingInterface",
        nib.mountIds.map((id) => name(refs.nibMounts, id)).join(", ") ||
          unknown,
      ],
      [
        "web.nib.offeredWidths",
        nib.widthIds.map((id) => name(refs.nibWidths, id)).join(", ") ||
          unknown,
      ],
      [
        "web.nib.defaultFeedMaterial",
        componentMaterial(nib.defaultFeedMaterial),
      ],
      [
        "web.nib.defaultHousingMaterial",
        componentMaterial(nib.defaultHousingMaterial),
      ],
      [
        "web.nib.offeredPlatingStyles",
        nib.platingStyles
          .map((style) =>
            t(
              `web.nib.styles.${style === "two-tone" ? "twoTone" : style === "reverse-two-tone" ? "reverseTwoTone" : style}`,
            ),
          )
          .join(", "),
      ],
    );
    if (nib.platingMetalIds.length)
      details.push([
        "web.nib.offeredPlatingMetals",
        nib.platingMetalIds
          .map((id) => name(refs.platingMetals, id))
          .join(", "),
      ]);
  }
  return (
    <section className="grid min-w-0 gap-4">
      <h2 className="text-lg font-semibold">
        {t(
          pen ? "web.fountainPen.bodyAndCapabilities" : "web.nib.specification",
        )}
      </h2>
      <p className="text-sm text-muted-foreground">{t("web.nib.mountHelp")}</p>
      <p className="text-sm text-muted-foreground">
        {t(pen ? "web.fountainPen.appearanceHelp" : "web.nib.baseMaterialHelp")}
      </p>
      <dl className="grid min-w-0 gap-4 border border-border bg-card p-6 sm:grid-cols-2">
        {details.map(([key, value]) => (
          <div
            key={key}
            className="grid min-w-0 content-start gap-1 text-sm wrap-anywhere"
          >
            <dt className="text-muted-foreground">{t(key)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {pen?.sectionOptions.length ? (
        <div className="grid gap-3">
          <h3 className="font-semibold">
            {t("web.fountainPen.sectionOptions")}
          </h3>
          <p className="text-sm text-muted-foreground">
            {t("web.fountainPen.sectionOptionsHelp")}
          </p>
          {pen.sectionOptions.map((section, index) => (
            <section
              key={section.id ?? index}
              className="grid min-w-0 gap-2 border border-border p-4 text-sm wrap-anywhere"
            >
              <h4 className="font-semibold">{section.name}</h4>
              <dl className="grid gap-3">
                <div>
                  <dt className="text-muted-foreground">
                    {t("web.nib.mountingInterface")}
                  </dt>
                  <dd>{name(refs.nibMounts, section.mountId)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    {t("web.fountainPen.includedNib")}
                  </dt>
                  <dd>
                    {section.defaultNibProductId === null
                      ? t("web.fountainPen.noIncludedNib")
                      : models([section.defaultNibProductId])}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    {t("web.fountainPen.compatibleNibModels")}
                  </dt>
                  <dd>{models(section.compatibleNibProductIds)}</dd>
                </div>
              </dl>
            </section>
          ))}
        </div>
      ) : null}
      {nib ? (
        <p className="text-sm text-muted-foreground">
          {t("web.nib.widthHelp")}
        </p>
      ) : null}
    </section>
  );
}
