import type {
  CatalogProductTypeSummary,
  PublicMakerPin,
} from "@package/services";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { AppShell } from "@/components/app-shell";
import { MakerMap, type MapProductType } from "@/components/maker-map";
import { catalogProductTypeLabel, useCatalogCopy } from "@/lib/catalog-copy";
import { formatMakerAddress } from "@/lib/maker-location";
import type { MapMaker } from "@/lib/maker-map-clusters";
import { useLocale } from "@/providers/locale-provider";

/** Id of the maker list, the skip link's target. */
const LIST_ID = "maker-map-list";

/** What the maker map page shows. */
export type MakerMapPageProps = {
  /** Located makers. */
  pins: readonly PublicMakerPin[];
  /** Product types, for the card's type names. */
  productTypes: readonly CatalogProductTypeSummary[];
};

/**
 * Shows every located maker on a world map, with a status line and the
 * maker list as the text alternative.
 *
 * @param props - Pins and product types.
 * @param props.pins - Located makers.
 * @param props.productTypes - Product types, for the card's type names.
 * @returns The maker map page.
 */
export function MakerMapPage({ pins, productTypes }: MakerMapPageProps) {
  const t = useCatalogCopy();
  const { locale } = useLocale();
  const makers = useMemo<MapMaker[]>(
    () =>
      pins.map((pin) => ({
        latitude: pin.latitude,
        longitude: pin.longitude,
        name: pin.name,
        place: formatMakerAddress(pin, locale),
        productTypes: pin.productTypes,
        slug: pin.slug,
      })),
    [locale, pins],
  );
  const typeNames: MapProductType[] = productTypes
    .filter(({ isPartOrAccessory }) => !isPartOrAccessory)
    .map(({ name, slug }) => ({
      name: catalogProductTypeLabel(t, slug, name),
      slug,
    }));
  const typeList = useMemo(
    () => new Intl.ListFormat(locale, { style: "short", type: "unit" }),
    [locale],
  );

  return (
    <AppShell
      breadcrumbItems={[{ label: t("web.navigation.makers"), to: "/makers" }]}
      title={t("web.makers.map.title")}
    >
      <main className="mx-auto grid w-full max-w-7xl gap-4 p-4 md:p-6">
        <header className="grid gap-2">
          <h1 className="m-0 text-3xl font-semibold">
            {t("web.makers.map.title")}
          </h1>
          <p className="m-0 text-muted-foreground">
            {t("web.makers.map.description")}
          </p>
          <p className="m-0 text-sm" role="status">
            {makers.length
              ? t("web.makers.map.shown", { count: makers.length })
              : t("web.makers.map.noneYet")}
          </p>
          <a
            className="sr-only focus:not-sr-only focus:w-fit focus:underline"
            href={`#${LIST_ID}`}
          >
            {t("web.makers.map.skipToList")}
          </a>
        </header>
        <MakerMap makers={makers} productTypes={typeNames} />
        <section aria-labelledby={`${LIST_ID}-title`} className="grid gap-2">
          <h2 className="m-0 text-xl font-semibold" id={`${LIST_ID}-title`}>
            {t("web.makers.map.list")}
          </h2>
          <ul
            className="m-0 grid list-none gap-1 p-0 sm:grid-cols-2 lg:grid-cols-3"
            id={LIST_ID}
          >
            {makers.map(({ name, place, productTypes: types, slug }) => {
              // The map card's types line, here for screen readers too.
              const typeLine = typeList.format(
                typeNames
                  .filter(({ slug: type }) => types.includes(type))
                  .map(({ name: type }) => type),
              );
              return (
                <li key={slug}>
                  <Link
                    className="underline-offset-4 hover:underline"
                    params={{ slug }}
                    to="/makers/$slug"
                  >
                    {name}
                  </Link>
                  <span className="text-muted-foreground">
                    {" "}
                    · {place}
                    {typeLine ? ` · ${typeLine}` : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      </main>
    </AppShell>
  );
}
