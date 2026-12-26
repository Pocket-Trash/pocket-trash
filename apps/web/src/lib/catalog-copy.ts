import { loggerMessages } from "@package/logger";
import type { CatalogProductType, NibDetails } from "@package/services";
import {
  formatTranslation,
  type SupportedLocale,
  type TranslationKey,
  translationKeys,
} from "@pocket-trash/localizations";
import { logger } from "@/lib/logger";
import { useLocale } from "@/providers/locale-provider";

/**
 * Known localization keys used to validate dynamic catalog copy requests.
 */
const translationKeySet: ReadonlySet<string> = new Set(translationKeys);
/**
 * Unknown localization keys already logged during this process.
 */
const reportedMissingKeys = new Set<string>();

/**
 * Formats catalog copy, logging each unknown key once and returning that key unchanged.
 *
 * @param key - Requested localization key.
 * @param values - Translation interpolation values.
 * @param locale - Locale used to format catalog copy.
 * @returns Localized copy, or the unknown key unchanged.
 */
export function formatCatalogCopy(
  key: string,
  values: Readonly<Record<string, unknown>>,
  locale: SupportedLocale,
) {
  if (!translationKeySet.has(key)) {
    if (!reportedMissingKeys.has(key)) {
      reportedMissingKeys.add(key);
      logger.error(loggerMessages.web.localizationKeyMissing, {
        attributes: { locale, translationKey: key },
      });
    }

    return key;
  }

  return formatTranslation(key as TranslationKey, values, locale);
}

/**
 * Returns a catalog-copy formatter bound to the active locale.
 *
 * @returns A formatter bound to the active locale.
 * @throws If used outside the locale provider.
 */
export function useCatalogCopy() {
  const { locale } = useLocale();

  return (key: string, values: Readonly<Record<string, unknown>> = {}) =>
    formatCatalogCopy(key, values, locale);
}

/**
 * Explains the actuator type consistently while retaining other catalog names.
 * @param t - Active-locale catalog formatter.
 * @param slug - Canonical product-type slug.
 * @param fallback - Existing type or maker-preferred label.
 * @returns Type label with actuator examples when relevant.
 */
export function catalogProductTypeLabel(
  t: ReturnType<typeof useCatalogCopy>,
  slug: string | null | undefined,
  fallback: string,
) {
  // Trends responses expose only the canonical English type name.
  return slug === "pen-actuator" ||
    (!slug && /^pen actuators?$/i.test(fallback))
    ? t("catalog.productTypes.pen-actuator")
    : fallback;
}

/**
 * Names a complete creation action independently of the type's display label.
 * @param t - Active-locale catalog formatter.
 * @param slug - Canonical product-type slug, when selected.
 * @returns Localized creation action or the unselected product fallback.
 */
export function catalogProductCreateLabel(
  t: ReturnType<typeof useCatalogCopy>,
  slug?: string,
) {
  if (slug === "fountain-pen") return t("web.fountainPen.create");
  if (slug === "nib") return t("web.nib.create");
  const key = `web.catalog.addProductType.${slug}`;
  return translationKeySet.has(key) ? t(key) : t("web.action.addProduct");
}

/**
 * Names a generic nib component material consistently in forms and details.
 * @param t - Active-locale catalog formatter.
 * @param material - Canonical generic material.
 * @returns Localized material label.
 */
export function nibComponentMaterialLabel(
  t: ReturnType<typeof useCatalogCopy>,
  material: NibDetails["defaultFeedMaterial"],
) {
  return t(
    material === "unknown"
      ? "web.slider.magnet.state.unknown"
      : material === "other"
        ? "web.trends.other"
        : `web.nib.componentMaterials.${material}`,
  );
}

/**
 * Names a canonical plating style consistently in forms and details.
 * @param t - Active-locale catalog formatter.
 * @param style - Canonical plating style.
 * @returns Localized style label.
 */
export function nibPlatingStyleLabel(
  t: ReturnType<typeof useCatalogCopy>,
  style: NibDetails["platingStyles"][number],
) {
  return t(
    `web.nib.styles.${style === "two-tone" ? "twoTone" : style === "reverse-two-tone" ? "reverseTwoTone" : style}`,
  );
}

/**
 * Returns the active-locale canonical product-type label.
 *
 * @param t - Active-locale catalog formatter.
 * @param productType - Canonical product-type key.
 * @param fallback - Persisted label used until a localization ships.
 * @returns Active-locale label or the persisted fallback.
 */
export function productTypeLabel(
  t: ReturnType<typeof useCatalogCopy>,
  productType: CatalogProductType,
  fallback: string,
) {
  const key = {
    "fountain-pen": "web.fountainPen.productType",
    nib: "web.nib.productType",
    pen: "web.pens.productType.pen",
    "pen-actuator": "web.pens.productType.actuator",
    "pen-clip": "web.pens.productType.clip",
    "pen-mechanism": "web.pens.productType.mechanism",
    "pen-tip": "web.pens.productType.tip",
    "pen-top-cap": "web.pens.productType.topCap",
    refill: "web.pens.productType.refill",
    slider: "web.slider.productType.slider",
    "slider-insert": "web.slider.productType.insert",
    "slider-plate": "web.slider.productType.plate",
    spinner: "web.slider.productType.spinner",
    "spinner-button": "web.slider.productType.spinnerButton",
  }[productType];
  const label = t(key as TranslationKey);
  return catalogProductTypeLabel(
    t,
    productType,
    label === key ? fallback : label,
  );
}
