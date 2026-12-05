import { htmlToMarkdown } from "@package/markdown";
import { hashObject } from "../lib/hash.js";
import { htmlToText } from "../lib/text.js";
import { isMatthewSoft404 } from "./source.js";
import { type MatthewItem, matthewItemSchema } from "./source-observation.js";
import { isMatthewImageUrl } from "./urls.js";

/** Extracts public product data without evaluating storefront JavaScript.
 * @param input - Frozen HTML, original source URL, and archive provenance.
 * @returns A confirmed fountain observation, or null for unsupported content.
 */
export function normalizeMatthewPage(input: {
  /** Public HTML or archived capture. */
  html: string;
  /** Original canonical maker URL. */
  url: string;
  /** Whether this content was verified from an archive. */
  archived: boolean;
  /** Exact verified archive capture URL. */
  archiveUrl?: string;
}): MatthewItem | null {
  const nodes = [
    ...input.html.matchAll(
      /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/giu,
    ),
  ].flatMap((match) => {
    try {
      return jsonNodes(JSON.parse(match[1] ?? ""));
    } catch {
      return [];
    }
  });
  const product = nodes.find((node) =>
    [node["@type"]].flat().includes("Product"),
  );
  const context = squarespaceContext(input.html);
  const item = object(context.item);
  // Squarespace may put the site's SEO title in Product.name; the item/H1 is the actual listing title.
  const title = htmlToText(
    text(item.title) ??
      input.html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/iu)?.[1] ??
      text(product?.name),
  );
  if (!title || isMatthewSoft404(input.html)) return null;
  const descriptionHtml =
    text(item.body) ??
    input.html.match(
      /<div\b[^>]*class\s*=\s*["'][^"']*\bproduct-description\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/iu,
    )?.[1] ??
    text(product?.description) ??
    text(item.excerpt) ??
    "";
  const descriptionText = htmlToText(descriptionHtml) ?? "";
  const category = text(product?.category) ?? text(item.productType) ?? "";
  if (
    /\b(?:ball\s?point|click|rollerball|grip[ -]section|replacement\s+(?:cap|clip)|nib\s+(?:unit|housing))\b/iu.test(
      `${title} ${category}`,
    )
  )
    return null;
  const fountainEvidence =
    /\bfountain\b/iu.test(`${title} ${category} ${descriptionText}`) ||
    (/\bnib\b/iu.test(descriptionText) &&
      /\b(?:converter|cartridge|eyedropper|piston|vacuum)\b/iu.test(
        descriptionText,
      ));
  if (!fountainEvidence) return null;
  const titleFamilies = [
    ...new Set(
      [...title.matchAll(/\b(og[123]|shonk)\b/giu)].map((match) =>
        match[1]?.toLowerCase(),
      ),
    ),
  ];
  const families = titleFamilies.length
    ? titleFamilies
    : [
        ...new Set(
          [
            ...`${category} ${descriptionText}`.matchAll(
              /\b(og[123]|shonk)\b/giu,
            ),
          ].map((match) => match[1]?.toLowerCase()),
        ),
      ];
  const family =
    families.length === 1 ? (families[0] as MatthewItem["family"]) : undefined;
  if (!family) return null;
  const serial =
    title.match(/#\s*(\d{1,6})\b/u)?.[1] ??
    descriptionText.match(
      /\b(?:pen\s*(?:number|no\.?|#)|serial\s*(?:number|no\.?|#))\s*(\d{1,6})\b/iu,
    )?.[1];
  const serialNumber = serial ? Number(serial) : null;
  const sourceId =
    text(item.id) ??
    input.html.match(/data-item-id\s*=\s*["']([a-f\d]{24})["']/iu)?.[1] ??
    (serialNumber ? `${family}:${serialNumber}` : hashObject(input.url));
  const descriptionParts = descriptionHtml
    .split(/<\/(?:p|div|li)>|<br\s*\/?>|[.;\n]+/iu)
    .map((part) => htmlToText(part) ?? "");
  const body = [
    title.replace(/\bnib\b[\s\S]*$/iu, ""),
    ...descriptionParts.filter(
      (part) =>
        /\b(?:body|barrel)\b/iu.test(part) ||
        !/\b(?:cap|thread|clip|nib|feed|housing|converter|cartridge|section)\b/iu.test(
          part,
        ),
    ),
  ].join(" ");
  const materials = matching(body, {
    titanium: /\btitanium\b|\bti\b/iu,
    zirconium: /\bzirconium\b|\bzirc\b/iu,
    copper: /\bcopper\b/iu,
    bronze: /(?<!anodi[sz]ed[ -])\bbronze\b(?![ -]anodi[sz]ed)/iu,
    mokume: /\bmoku[ -]?me\b/iu,
    peek: /\bpeek\b/iu,
    "stainless-steel": /\bstainless(?:\s+steel)?\b/iu,
    ebonite: /\bebonite\b/iu,
  });
  const finishes = matching(body, {
    satin: /\bsatin\b/iu,
    blasted: /\b(?:bead[ -]?)?blast(?:ed)?\b/iu,
    anodized: /\banodi[sz](?:ed|ation)\b/iu,
    flamed: /\bflam(?:ed|e)\b/iu,
    polished: /\bpolish(?:ed)?\b/iu,
    brushed: /\bbrush(?:ed)?\b/iu,
  });
  const colors = matching(body, {
    "light-blue": /\blight[ -]blue\b/iu,
    "dark-blue": /\bdark[ -]blue\b/iu,
    blue: /(?<!light[ -]|dark[ -])\bblue\b/iu,
    pink: /\bpink\b/iu,
    purple: /\bpurple\b/iu,
    green: /\bgreen\b/iu,
    bronze: /\b(?:bronze[ -]anodi[sz]ed|anodi[sz]ed[ -]bronze)\b/iu,
    gold: /\b(?:gold[ -]anodi[sz]ed|anodi[sz]ed[ -]gold)\b/iu,
  });
  const patterns = matching(body, {
    grooved: /\bgroov(?:ed|es)\b/iu,
    swirl: /\bswirl(?:ed)?\b/iu,
    dimple: /\bdimpl(?:e|ed|es)\b/iu,
    bark: /\bbark\b/iu,
  });
  const unmappedTerms = [
    ...new Set(
      body.match(
        /\b(?:damascus|damtanium|timascus|zircuti|superconductor|crystal\s+titanium)\b/giu,
      ) ?? [],
    ),
  ];
  const residualTitle = unmappedAppearanceText(title);
  for (const part of descriptionParts) {
    if (
      !/\b(?:body|barrel|finish|texture|pattern|surface|finials?|grip|colou?r)\b/iu.test(
        part,
      ) ||
      /\b(?:diameter|length|weight|width|dimension|mm|inches)\b/iu.test(part)
    )
      continue;
    if (unmappedAppearanceText(part)) unmappedTerms.push(part.trim());
  }
  if (
    residualTitle &&
    !unmappedTerms.some((term) =>
      term.toLowerCase().includes(residualTitle.toLowerCase()),
    )
  )
    unmappedTerms.push(residualTitle);
  const cc = /\b(?:cartridge|converter|schmidt\s*k5)\b|\bc\s*\/\s*c\b/iu.test(
    descriptionText,
  );
  const galleryImages = [...input.html.matchAll(/<img\b[^>]*>/giu)].flatMap(
    ([tag]) => {
      if (
        !/class\s*=\s*["'][^"']*(?:product-gallery|ProductItem-gallery)[^"']*["']/u.test(
          tag,
        )
      )
        return [];
      const value =
        tag.match(/\bdata-(?:src|image)\s*=\s*["']([^"']+)["']/iu)?.[1] ??
        tag.match(/\bsrc\s*=\s*["']([^"']+)["']/iu)?.[1];
      return value ? [value.replace(/&amp;/gu, "&")] : [];
    },
  );
  const embeddedImages = Array.isArray(item.items) ? item.items : [];
  const imageValues = galleryImages.length
    ? galleryImages
    : embeddedImages.length
      ? embeddedImages
      : [product?.image].flat();
  const images = imageValues
    .flatMap((value) => {
      const image = object(value);
      const sourceUrl =
        typeof value === "string"
          ? value
          : (text(image.assetUrl) ?? text(image.url) ?? text(image.contentUrl));
      if (!sourceUrl || !isMatthewImageUrl(sourceUrl)) return [];
      return [
        {
          sourceImageId:
            text(image.id) ?? hashObject(new URL(sourceUrl).pathname),
          sourceUrl,
        },
      ];
    })
    .filter(
      (image, index, all) =>
        all.findIndex(
          (candidate) => candidate.sourceImageId === image.sourceImageId,
        ) === index,
    )
    .map((image, position) => ({ ...image, position }));
  const observation = {
    family,
    sourceId,
    serialNumber,
    productUrl: input.url,
    verification: input.archived ? ("archived" as const) : ("live" as const),
    archiveUrl: input.archiveUrl ?? null,
    title: title.slice(0, 500),
    description: htmlToMarkdown(descriptionHtml)?.slice(0, 5000) ?? null,
    materials,
    finishes,
    colors,
    patterns,
    unmappedTerms,
    images,
    connectorFamily: cc ? ("international" as const) : null,
    cartridgeConverterLength: cc
      ? family === "shonk"
        ? ("short" as const)
        : ("short-and-long" as const)
      : null,
  };
  return matthewItemSchema.parse({
    ...observation,
    detailsHash: hashObject(observation),
  });
}

/** Returns a plain data object without evaluating arbitrary prototypes.
 * @param value - Parsed JSON data.
 * @returns Object fields, or an empty object for non-object values.
 */
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Reads a nonempty JSON string.
 * @param value - Candidate field value.
 * @returns Trimmed text, or undefined for non-text values.
 */
function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Flattens JSON-LD arrays and graph containers without following arbitrary nested data.
 * @param value - Parsed structured-data root.
 * @returns Plain JSON-LD nodes.
 */
function jsonNodes(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(jsonNodes);
  const node = object(value);
  return [node, ...(node["@graph"] ? jsonNodes(node["@graph"]) : [])];
}

/** Removes recognized appearance vocabulary and structural words, leaving terms for human review.
 * @param value - Source title or an explicit body/appearance phrase.
 * @returns Unsupported words without punctuation or serial/dimension digits.
 */
function unmappedAppearanceText(value: string): string {
  return value
    .replace(
      /\b(?:og[123]|shonk|fountain|pens?|titanium|ti|zirconium|zirc|copper|bronze|moku[ -]?me|peek|stainless|steel|satin|blast(?:ed)?|bead|anodi[sz]ed|flam(?:e|ed)|polish(?:ed)?|brush(?:ed)?|blue|light|dark|pink|purple|green|gold|groov(?:ed|es)|swirl|dimpl(?:e|ed|es)|bark|matthew|martin|makes|body|barrel|finish|finishes|surface|pattern|texture|grip|colou?r|finials?|with|and|a|the)\b/giu,
      " ",
    )
    .replace(/#?\d+(?:\.\d+)?|[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/** Selects only known, source-supported vocabulary.
 * @param source - Body or appearance text.
 * @param patterns - Canonical slugs with reviewed matching expressions.
 * @returns Matching canonical slugs in declaration order.
 */
function matching(source: string, patterns: Record<string, RegExp>): string[] {
  return Object.entries(patterns).flatMap(([slug, pattern]) =>
    pattern.test(source) ? [slug] : [],
  );
}

/** Parses the bounded embedded Squarespace JSON literal without running script code.
 * @param html - Source HTML document.
 * @returns Public context data, or an empty object when absent or invalid.
 */
function squarespaceContext(html: string): Record<string, unknown> {
  const assignment = /\bSQUARESPACE_CONTEXT\s*=\s*(\{)/u.exec(html);
  if (!assignment) return {};
  const start = assignment.index + assignment[0].length - 1;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let index = start; index < html.length; index += 1) {
    const character = html[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === "{") depth += 1;
    else if (character === "}" && --depth === 0) {
      try {
        return object(JSON.parse(html.slice(start, index + 1)));
      } catch {
        return {};
      }
    }
  }
  return {};
}
