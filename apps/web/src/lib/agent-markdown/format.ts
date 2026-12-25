import { htmlToMarkdown, markdownToHtml } from "@package/markdown";
import {
  DEFAULT_LOCALE,
  formatTranslation,
  type TranslationKey,
} from "@pocket-trash/localizations";
import { formatFileSize } from "@/lib/file-size";

/**
 * Formats a translation in the default locale, the only locale agents get.
 *
 * @param key - Translation key.
 * @param values - Interpolation values.
 * @returns English text.
 */
export function t(
  key: TranslationKey,
  values: Record<string, string | number> = {},
) {
  return formatTranslation(key, values, DEFAULT_LOCALE);
}

/**
 * Joins Markdown blocks with blank lines.
 *
 * @param blocks - Blocks, with empty ones skipped.
 * @returns Markdown document ending in a newline.
 */
export function blocks(...blocks: (string | false | null | undefined)[]) {
  return `${blocks.filter(Boolean).join("\n\n")}\n`;
}

/**
 * Keeps a value from breaking a table row.
 *
 * @param value - Cell text or number.
 * @returns Escaped cell text.
 */
export function cell(value: string | number) {
  return String(value)
    .replace(/\|/gu, "\\|")
    .replace(/[\r\n]+/gu, " ");
}

/**
 * Keeps a stored name from adding Markdown structure: one line, with link, HTML and leading block markers escaped.
 *
 * @param value - Name from the catalog or a collection.
 * @returns Literal Markdown text.
 */
export function text(value: string) {
  return value
    .replace(/[\r\n]+/gu, " ")
    .replace(/[\\[\]<>]/gu, "\\$&")
    .replace(/^([#>+*-])/u, "\\$1")
    .replace(/^(\d+)([.)])/u, "$1\\$2");
}

/**
 * Builds a Markdown table.
 *
 * @param headings - Column headings.
 * @param rows - Rows of cells.
 * @returns Markdown table.
 */
export function table(headings: string[], rows: (string | number)[][]) {
  return [
    `| ${headings.map(cell).join(" | ")} |`,
    `| ${headings.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
  ].join("\n");
}

/**
 * Links a label when it has a destination.
 *
 * @param label - Link text.
 * @param href - Destination, if any.
 * @returns Markdown link or plain text.
 */
export function link(label: string, href: string | undefined) {
  return href ? `[${text(label)}](${href})` : text(label);
}

/**
 * Cleans user-written Markdown the way the page does: render it through the
 * shared sanitizer, which drops raw HTML, comments, images and unsafe links,
 * then turn the result back into Markdown.
 *
 * @param markdown - Stored description or note.
 * @returns Clean Markdown, or `null` when nothing is left.
 */
export function userText(markdown: string | null | undefined) {
  return htmlToMarkdown(markdownToHtml(markdown));
}

/**
 * Accepts an outside address only when it is http or https.
 *
 * @param value - Stored address.
 * @returns Address safe for a Markdown link, or `undefined`.
 */
export function externalHref(value: string | null | undefined) {
  if (!value || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  return url.href.replace(/\(/gu, "%28").replace(/\)/gu, "%29");
}

/** A stored image with the fields agents may see. */
export type MarkdownImage = {
  /** Original upload's content type. */
  contentType: string;
  /** Trash time; trashed images are never printed. */
  deletedAt: Date | string | null;
  /** Original upload's file name. */
  fileName: string;
  /** Display order. */
  position: number;
  /** Original upload's size in bytes. */
  size: number;
  /** Delivery address, signed when the server could sign it. */
  url: string;
};

/**
 * Returns an image address only when it carries a token and an expiry.
 *
 * @param value - Delivery address from the loaded data.
 * @returns The signed address, or `undefined` for an unsigned one.
 */
export function signedImageUrl(value: string) {
  if (!URL.canParse(value)) return undefined;
  const { searchParams } = new URL(value);
  return searchParams.get("token") && Number(searchParams.get("expires"))
    ? value
    : undefined;
}

/**
 * Keeps live images in display order.
 *
 * @param images - Stored images.
 * @returns Images without trashed ones, sorted by position.
 * @template T - Image record.
 */
export function liveImages<T extends MarkdownImage>(images: readonly T[]) {
  return images
    .filter((image) => !image.deletedAt)
    .sort((left, right) => left.position - right.position);
}

/**
 * Says when the earliest printed image link stops working.
 *
 * @param urls - Printed image addresses.
 * @returns Expiry line, or `undefined` when no link was printed.
 */
export function imageExpiry(urls: readonly (string | undefined)[]) {
  const expires = urls.flatMap((url) =>
    url ? [Number(new URL(url).searchParams.get("expires"))] : [],
  );
  if (!expires.length) return undefined;
  return t("web.agentMarkdown.imageLinksExpire", {
    time: new Date(Math.min(...expires) * 1000).toISOString(),
  });
}

/**
 * Links a record's lead image, for lists.
 *
 * @param image - Lead image, if any.
 * @param alt - What the image shows.
 * @returns Markdown link, or an empty cell when there is no signed image.
 */
export function leadImage(image: MarkdownImage | undefined, alt: string) {
  const url = image && signedImageUrl(image.url);
  return url ? `[${text(alt)}](${url})` : "";
}

/**
 * Lists a detail page's images: each one's signed link, what it shows, file
 * name, original type and size, in display order, then when the links expire.
 *
 * @param images - Stored images.
 * @param alt - Describes what one image shows.
 * @param heading - Section heading; defaults to the images label.
 * @returns Markdown section, or `undefined` when there are no live images.
 * @template T - Image record.
 */
export function imageSection<T extends MarkdownImage>(
  images: readonly T[],
  alt: (image: T) => string,
  heading = t("web.resources.upload.imagesLabel"),
) {
  const live = liveImages(images);
  if (!live.length) return undefined;
  const urls = live.map((image) => signedImageUrl(image.url));
  return blocks(
    `## ${heading}`,
    live
      .map((image, index) => {
        const url = urls[index];
        const shows = text(alt(image));
        return [
          `${index + 1}. ${url ? `![${shows}](${url})` : shows}`,
          `   ${t("web.resources.detail.filename", { filename: text(image.fileName) })}`,
          `   ${t("web.agentMarkdown.imageOriginal", {
            size: formatFileSize(image.size, DEFAULT_LOCALE),
            type: text(image.contentType),
          })}`,
        ].join("\n");
      })
      .join("\n"),
    imageExpiry(urls),
  ).trimEnd();
}
