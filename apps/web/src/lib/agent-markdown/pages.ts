import {
  type ChangelogCategorySlug,
  changelogCategories,
  DEFAULT_LOCALE,
  getChangelogCategoryTitle,
} from "@pocket-trash/localizations";
import {
  type ChangelogEntry,
  type ChangelogPage,
  getChangelogEntries,
  getChangelogEntry,
  paginateChangelog,
} from "@/lib/changelog-content";
import {
  getHelpDocument,
  getHelpDocuments,
  type HelpDocument,
} from "@/lib/help-content";
import { getLegalDocument } from "@/lib/legal-content";
import type { FileRouteTypes } from "@/routeTree.gen";
import {
  makerPage,
  makersPage,
  materialPage,
  materialsPage,
  productPage,
  productsPage,
} from "./catalog";
import {
  collectionItemPage,
  collectionOwnerPage,
  collectionPage,
  collectionsPage,
  userProfilePage,
} from "./community";
import { blocks, t } from "./format";
import { personalTrendsPage, publicTrendsPage } from "./trends";

/** A route ID from the generated route tree. */
export type RouteId = FileRouteTypes["id"];

/** Loaded state of one matched route. */
export type MarkdownMatch = {
  /** Data returned by the route loader. */
  loaderData?: unknown;
  /** Parsed path parameters. */
  params: Record<string, unknown>;
  /** Parsed URL search values. */
  search?: unknown;
};

/**
 * Formats a loaded route as Markdown.
 *
 * @param match - Loaded route state.
 * @returns The page as Markdown, or `undefined` when it has no content.
 */
export type MarkdownPage = (match: MarkdownMatch) => string | undefined;

/**
 * Formats a dated help or legal document.
 *
 * @param document - Parsed document.
 * @param date - Publication or effective date.
 * @param suffix - Text after the date, such as the version.
 * @returns Markdown document.
 */
function datedDocument(
  document: HelpDocument,
  date: string | undefined,
  suffix = "",
) {
  const modified = document.metadata.dateModified;
  return blocks(
    `# ${document.metadata.title}`,
    `${t(modified ? "web.help.dateModified" : "web.help.datePublished")}: ${modified ?? date}${suffix}`,
    document.body,
  );
}

/**
 * Formats a legal document with its version.
 *
 * @param slug - Legal document slug.
 * @returns Markdown document.
 */
function legalPage(slug: string) {
  const document = getLegalDocument(slug);
  return datedDocument(
    document,
    document.metadata.effectiveDate,
    ` · v${document.metadata.version}`,
  );
}

/**
 * Formats a changelog entry's date line.
 *
 * @param entry - Changelog entry.
 * @returns Labeled date.
 */
function entryDate(entry: ChangelogEntry) {
  const label = t(
    entry.dateModified
      ? "web.changelog.dateModified"
      : "web.changelog.datePublished",
  );
  return `${label}: ${entry.dateModified ?? entry.datePublished}`;
}

/**
 * Formats one page of changelog entries, all or one category.
 *
 * @param page - Selected page of entries.
 * @param category - Category, when the list is filtered.
 * @returns Markdown document.
 */
function changelogList(page: ChangelogPage, category?: ChangelogCategorySlug) {
  const base = category ? `/changelog/${category}` : "/changelog";
  /**
   * Builds a page link.
   *
   * @param number - One-based page number.
   * @returns Page address.
   */
  const href = (number: number) =>
    number <= 1 ? base : `${base}?page=${number}`;
  return blocks(
    `# ${category ? getChangelogCategoryTitle(category, DEFAULT_LOCALE) : t("web.navigation.changelog")}`,
    [
      `- [${t("web.changelog.allCategories")}](/changelog)`,
      ...Object.keys(changelogCategories).map(
        (slug) =>
          `- [${getChangelogCategoryTitle(slug as ChangelogCategorySlug, DEFAULT_LOCALE)}](/changelog/${slug})`,
      ),
    ].join("\n"),
    page.entries.length
      ? page.entries
          .map((entry) =>
            blocks(
              `## [${entry.title}](/changelog/${entry.slug})`,
              entryDate(entry),
              entry.body,
            ).trimEnd(),
          )
          .join("\n\n")
      : t(category ? "web.changelog.emptyCategory" : "web.changelog.empty"),
    page.pageCount > 1 &&
      [
        t("web.changelog.pageStatus", {
          page: page.page,
          pageCount: page.pageCount,
        }),
        page.page > 1 &&
          `[${t("web.changelog.previousPage")}](${href(page.page - 1)})`,
        page.page < page.pageCount &&
          `[${t("web.changelog.nextPage")}](${href(page.page + 1)})`,
      ]
        .filter(Boolean)
        .join(" · "),
  );
}

/** Markdown versions of public pages, keyed by route ID. */
export const markdownPages: Partial<Record<RouteId, MarkdownPage>> = {
  /**
   * Homepage: links to each public section.
   *
   * @returns Markdown.
   */
  "/": () =>
    blocks(
      `# ${t("web.site.name")}`,
      (
        [
          ["web.navigation.products", "/products"],
          ["web.navigation.collections", "/collections"],
          ["web.navigation.makers", "/makers"],
          ["web.navigation.materials", "/materials"],
          ["web.navigation.resources", "/resources"],
          ["web.navigation.help", "/help"],
          ["web.navigation.changelog", "/changelog"],
        ] as const
      )
        .map(([key, href]) => `- [${t(key)}](${href})`)
        .join("\n"),
    ),
  /**
   * Changelog: one page of entries.
   *
   * @param match - Loaded route; `loaderData` is the page number.
   * @returns Markdown, or `undefined` for a page past the end.
   */
  "/changelog/": ({ loaderData }) => {
    const page = paginateChangelog(
      getChangelogEntries(DEFAULT_LOCALE),
      loaderData as number,
    );
    return page && changelogList(page);
  },
  /**
   * Changelog entry or category page.
   *
   * @param match - Loaded route; `loaderData` names the entry or category page.
   * @returns Markdown, or `undefined` when the entry or page does not exist.
   */
  "/changelog/$slug": ({ loaderData }) => {
    const data = loaderData as
      | {
          /** Single entry page. */
          kind: "entry";
          /** Entry slug. */
          slug: string;
        }
      | {
          /** Category list page. */
          kind: "category";
          /** Category slug. */
          category: ChangelogCategorySlug;
          /** One-based page number. */
          page: number;
        };
    if (data.kind === "category") {
      const page = paginateChangelog(
        getChangelogEntries(DEFAULT_LOCALE, data.category),
        data.page,
      );
      return page && changelogList(page, data.category);
    }
    const entry = getChangelogEntry(DEFAULT_LOCALE, data.slug);
    return (
      entry &&
      blocks(
        `# ${entry.title}`,
        entryDate(entry),
        entry.categories
          .map(
            (category) =>
              `[${getChangelogCategoryTitle(category, DEFAULT_LOCALE)}](/changelog/${category})`,
          )
          .join(" · "),
        entry.body,
      )
    );
  },
  "/collections/": collectionsPage,
  "/collections/$userId": collectionOwnerPage,
  "/collections_/$userId/$collectionId": collectionPage,
  "/collections_/$userId/$collectionId_/$collectionItemId": collectionItemPage,
  /**
   * Contact page.
   *
   * @returns Markdown.
   */
  "/contact": () =>
    blocks(`# ${t("web.navigation.contact")}`, t("web.help.comingSoon")),
  /**
   * Help index: topics and contact.
   *
   * @returns Markdown.
   */
  "/help/": () =>
    blocks(
      `# ${t("web.navigation.help")}`,
      t("web.help.developmentCallout"),
      `## ${t("web.help.topics")}`,
      getHelpDocuments(DEFAULT_LOCALE)
        .map(
          (document) =>
            `- [${document.metadata.title}](/help/${document.slug})`,
        )
        .join("\n"),
      `## ${t("web.help.contact")}`,
      t("web.help.comingSoon"),
    ),
  /**
   * Help topic.
   *
   * @param match - Loaded route; `loaderData` is the topic slug.
   * @returns Markdown, or `undefined` for an unknown topic.
   */
  "/help/$slug": ({ loaderData }) => {
    const document = getHelpDocument(DEFAULT_LOCALE, loaderData as string);
    return document && datedDocument(document, document.metadata.datePublished);
  },
  "/makers/": makersPage,
  "/makers/$slug": makerPage,
  "/materials/": materialsPage,
  "/materials/$materialSlug": materialPage,
  "/materials/$materialSlug_/$materialSpecificSlug": materialPage,
  /**
   * Privacy policy.
   *
   * @returns Markdown.
   */
  "/privacy": () => legalPage("privacy-policy"),
  "/products/": productsPage,
  "/products/$productTypeSlug/$productSlug": productPage,
  /**
   * Terms of service.
   *
   * @returns Markdown.
   */
  "/terms-of-service": () => legalPage("terms-of-service"),
  "/trends": publicTrendsPage,
  "/users/$username/trends": personalTrendsPage,
  "/users/$username_": userProfilePage,
};
