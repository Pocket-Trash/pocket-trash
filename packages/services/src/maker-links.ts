import { z } from "zod";

/** Link kinds in the order the admin form offers them. */
export const makerLinkKinds = [
  "website",
  "instagram",
  "facebook",
  "youtube",
  "x",
  "bluesky",
  "tiktok",
  "reddit",
  "threads",
  "etsy",
  "discord",
  "kickstarter",
  "patreon",
  "pinterest",
  "linkedin",
  "other",
] as const;

/** One kind of maker link. */
export type MakerLinkKind = (typeof makerLinkKinds)[number];

/** A maker's website or social link, in display order. */
export type MakerLink = {
  /** Which site the link points to. */
  kind: MakerLinkKind;
  /** Optional name shown as the link text, 1 to 80 characters. */
  label: string | null;
  /** Full https address, at most 2048 characters. */
  url: string;
};

/** Most links one maker can have. */
export const maxMakerLinks = 50;
/** Longest link address, in characters. */
export const maxMakerLinkUrlLength = 2048;
/** Longest link name, in characters. */
export const maxMakerLinkLabelLength = 80;

/** Domains each social kind accepts; any subdomain of them counts too. */
const socialHosts: Readonly<
  Record<Exclude<MakerLinkKind, "other" | "website">, RegExp>
> = {
  bluesky: /^bsky\.app$/,
  discord: /^discord\.(?:gg|com)$/,
  etsy: /^etsy\.com$/,
  facebook: /^(?:facebook\.com|fb\.com|fb\.me)$/,
  instagram: /^instagram\.com$/,
  kickstarter: /^(?:kickstarter\.com|kck\.st)$/,
  linkedin: /^linkedin\.com$/,
  patreon: /^patreon\.com$/,
  // pinterest.com and its country sites, such as pinterest.ca and pinterest.co.uk.
  pinterest: /^pinterest\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/,
  reddit: /^reddit\.com$/,
  threads: /^threads\.(?:net|com)$/,
  tiktok: /^tiktok\.com$/,
  x: /^(?:x\.com|twitter\.com)$/,
  youtube: /^(?:youtube\.com|youtu\.be)$/,
};

/**
 * Checks a host, or any parent domain of it, against a kind's domains, so
 * `www.`, `m.` and other subdomains such as `harbour.etsy.com` match.
 *
 * @param pattern - The kind's domains.
 * @param hostname - The address's host.
 * @returns Whether the host belongs to the kind.
 */
function hostMatches(pattern: RegExp, hostname: string): boolean {
  const labels = hostname.split(".");
  return labels.some((_, index) => pattern.test(labels.slice(index).join(".")));
}

/**
 * Reads a link's host.
 *
 * @param url - The address.
 * @returns The host, or `null` when the address does not parse.
 */
function linkHost(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/**
 * Finds the social kind a pasted address belongs to, so the form can fill it in.
 *
 * @param url - The pasted address.
 * @returns The kind, or `null` for any other site.
 */
export function detectMakerLinkKind(url: string): MakerLinkKind | null {
  const host = linkHost(url.trim());
  if (!host) return null;
  for (const [kind, pattern] of Object.entries(socialHosts))
    if (hostMatches(pattern, host)) return kind as MakerLinkKind;
  return null;
}

/**
 * Checks one link address for its kind.
 *
 * @param kind - The link's kind.
 * @param url - The trimmed address.
 * @returns A translation key for the problem, or `null` when the address is fine.
 */
export function makerLinkUrlIssue(
  kind: MakerLinkKind,
  url: string,
):
  | "web.admin.makers.linkHostMismatch"
  | "web.admin.makers.linkUrlInvalid"
  | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "web.admin.makers.linkUrlInvalid";
  }
  if (
    url.length > maxMakerLinkUrlLength ||
    // The URL parser also reads `HTTPS://` and `https:host`; the database wants the text as stored.
    !url.startsWith("https://") ||
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    !parsed.hostname.includes(".")
  )
    return "web.admin.makers.linkUrlInvalid";
  if (kind === "website" || kind === "other") return null;
  return hostMatches(socialHosts[kind], parsed.hostname)
    ? null
    : "web.admin.makers.linkHostMismatch";
}

/** One submitted link, trimmed, with a blank name turned into `null`. */
const makerLinkRowSchema = z.object({
  kind: z.enum(makerLinkKinds),
  label: z
    .string()
    .trim()
    .nullable()
    .transform((value) => value || null),
  url: z.string().trim(),
});

/**
 * A maker's whole link list, as the admin form submits it. Each problem is
 * reported on its row's `url` or `label` with a translation key as the message.
 */
export const makerLinksSchema = z
  .array(makerLinkRowSchema)
  .max(maxMakerLinks, "web.admin.makers.linksTooMany")
  .superRefine((links, context) => {
    const seen = new Set<string>();
    for (const [index, { kind, label, url }] of links.entries()) {
      if (label && label.length > maxMakerLinkLabelLength)
        context.addIssue({
          code: "custom",
          message: "web.admin.makers.linkNameTooLong",
          path: [index, "label"],
        });
      const issue = makerLinkUrlIssue(kind, url);
      if (issue)
        context.addIssue({
          code: "custom",
          message: issue,
          path: [index, "url"],
        });
      else if (seen.has(url))
        context.addIssue({
          code: "custom",
          message: "web.admin.makers.linkDuplicate",
          path: [index, "url"],
        });
      seen.add(url);
    }
  });
