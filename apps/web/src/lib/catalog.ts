import {
  nextAvailableSlug,
  slugify,
  slugPattern,
} from "@package/services/catalog-slug";
import {
  type DimensionMeasurement,
  measurementsEqual,
} from "@package/services/measurements";

export {
  normalizeOptionalUrl,
  positiveDecimalSchema,
} from "@package/services/product-input";
export { nextAvailableSlug, slugify, slugPattern };

/**
 * Returns a name-sorted copy of the material list.
 *
 * @param materials - Materials to sort.
 * @returns A new name-sorted material array.
 * @template T - Lookup or item shape preserved by the operation.
 */
export function sortMaterials<
  T extends {
    /**
     * Human-readable display name.
     */
    name: string;
  },
>(materials: readonly T[]): T[] {
  return [...materials].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Builds an order-preserving label for one material combination.
 *
 * @param materials - General or specific material components to label.
 * @returns Component labels joined with a plus sign.
 */
export function materialCombinationLabel(
  materials: readonly {
    /** General material name. */
    name: string;
    /** Optional specific alloy or grade. */
    specific?: {
      /** Specific alloy or grade name. */
      name: string;
    } | null;
  }[],
): string {
  return materials
    .map(({ name, specific }) => specific?.name ?? name)
    .join(" + ");
}

/**
 * Returns name-sorted buttons matching the requested diameter, or all buttons when it is empty.
 *
 * @param buttons - Buttons to filter and sort.
 * @param diameter - Requested diameter, or an empty value to include every diameter.
 * @returns A new filtered and name-sorted button array.
 * @template T - Lookup or item shape preserved by the operation.
 */
export function filterButtonsByDiameter<
  T extends {
    /** Stored button diameter, or `null` when unspecified. */
    diameter: DimensionMeasurement | null;
    /** Human-readable button name. */
    name: string;
  },
>(buttons: readonly T[], diameter: DimensionMeasurement): T[] {
  const requested = diameter.value ? diameter : null;
  return [...buttons]
    .filter(
      (button) =>
        requested === null ||
        (button.diameter !== null &&
          measurementsEqual(button.diameter, requested)),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Builds an appearance label from finish, color, pattern, and color-effect names.
 *
 * @param option - Finish option to label.
 * @returns The composed finish label, possibly empty.
 */
export function finishOptionLabel(option: {
  /** Color effect applied to the option, or `null` for uncolored options. */
  colorEffect: {
    /**
     * Human-readable display name.
     */
    name: string;
    /** Stable color-effect slug. */
    slug: string;
  } | null;
  /** Colors composing the option. */
  colors: Array<{
    /**
     * Human-readable display name.
     */
    name: string;
  }>;
  /** Finishes composing the option. */
  finishes: Array<{
    /**
     * Human-readable display name.
     */
    name: string;
  }>;
  /** Optional reusable pattern. */
  pattern?: {
    /** Human-readable display name. */
    name: string;
  } | null;
}): string {
  const colors = option.colors.map(({ name }) => name);
  const colorLabel =
    option.colorEffect?.slug === "fade"
      ? `${colors.join(" → ")} ${option.colorEffect.name}`
      : colors.join(" + ");
  return [
    option.finishes.map(({ name }) => name).join(" + "),
    colorLabel,
    option.pattern?.name ?? "",
  ]
    .filter(Boolean)
    .join(" · ");
}
