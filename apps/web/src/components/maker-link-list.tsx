import {
  faDiscord,
  faEtsy,
  faInstagram,
  faKickstarterK,
  faLinkedin,
  faPatreon,
  faPinterestP,
  faSquareBluesky,
  faSquareFacebook,
  faSquareReddit,
  faThreads,
  faTiktok,
  faXTwitter,
  faYoutube,
} from "@awesome.me/kit-64c2f1f813/icons/classic/brands";
import {
  faLinkSimple,
  faMessage,
} from "@awesome.me/kit-64c2f1f813/icons/classic/light";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { MakerLink, MakerLinkKind, MakerPhone } from "@package/services";
import { useId } from "react";
import { useCatalogCopy } from "@/lib/catalog-copy";

/** The icon shown before each kind of link. */
export const makerLinkIcons: Readonly<Record<MakerLinkKind, IconDefinition>> = {
  bluesky: faSquareBluesky,
  discord: faDiscord,
  etsy: faEtsy,
  facebook: faSquareFacebook,
  instagram: faInstagram,
  kickstarter: faKickstarterK,
  linkedin: faLinkedin,
  other: faLinkSimple,
  patreon: faPatreon,
  pinterest: faPinterestP,
  reddit: faSquareReddit,
  threads: faThreads,
  tiktok: faTiktok,
  // shortcut: the Kit has no light globe yet; switch to faGlobe once Roy adds it.
  website: faLinkSimple,
  x: faXTwitter,
  youtube: faYoutube,
};

/**
 * Shortens an address for display: no `https://`, `www.` or trailing slash.
 *
 * @param url - Full address.
 * @returns The address as link text.
 */
export function displayLinkUrl(url: string): string {
  return url.replace(/^https:\/\/(?:www\.)?/, "").replace(/\/$/, "");
}

/** The icon shown before the phone number. */
// shortcut: the Kit has no light phone yet; switch to faPhone once Roy adds it.
const phoneIcon = faMessage;

/** Properties for a maker's contact and links section. */
interface MakerLinkListProps {
  /** Websites and social links in the admin's order. */
  links: readonly MakerLink[];
  /** Phone number, listed before the links. */
  phone: MakerPhone | null;
  /** The maker's main website, listed first. */
  rootUrl: string | null;
}

/**
 * Lists a maker's phone, websites, then social links, under "Contact and
 * links". Each line is an icon, a colon and the link; a named link shows its
 * name as the link text.
 *
 * @param props - Phone, links and main website.
 * @returns The section, or nothing when the maker has no phone or links.
 */
export function MakerLinkList({ links, phone, rootUrl }: MakerLinkListProps) {
  const t = useCatalogCopy();
  const headingId = useId();
  const lines: MakerLink[] = [
    ...(rootUrl
      ? [{ kind: "website" as const, label: null, url: rootUrl }]
      : []),
    ...links.filter(({ kind }) => kind === "website"),
    ...links.filter(({ kind }) => kind !== "website"),
  ];
  if (!lines.length && !phone) return null;
  return (
    <section aria-labelledby={headingId} className="grid gap-3">
      <h2 className="m-0 text-xl font-semibold" id={headingId}>
        {t("web.makers.contactAndLinks")}
      </h2>
      <ul className="m-0 grid list-none gap-2 p-0 text-sm">
        {phone && (
          <li className="flex items-baseline gap-2">
            <FontAwesomeIcon
              aria-hidden="true"
              className="size-4 shrink-0 self-center text-muted-foreground"
              icon={phoneIcon}
            />
            <span className="min-w-0">
              <span className="sr-only">{t("web.makers.phone")}: </span>
              <span aria-hidden="true">: </span>
              <a
                className="underline underline-offset-2"
                href={`tel:${phone.e164}`}
              >
                {phone.display}
              </a>
            </span>
          </li>
        )}
        {lines.map(({ kind, label, url }, index) => (
          // The main website may repeat as a link, so the URL alone is not unique.
          <li className="flex items-baseline gap-2" key={`${index}-${url}`}>
            <FontAwesomeIcon
              aria-hidden="true"
              className="size-4 shrink-0 self-center text-muted-foreground"
              icon={makerLinkIcons[kind]}
            />
            <span className="min-w-0">
              <span className="sr-only">
                {t(`web.makers.linkKind.${kind}`)}:{" "}
              </span>
              <span aria-hidden="true">: </span>
              <a
                className="underline underline-offset-2 [overflow-wrap:anywhere]"
                href={url}
                rel="noopener noreferrer"
                target="_blank"
              >
                {label ?? displayLinkUrl(url)}
              </a>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
