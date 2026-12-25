import type {
  CatalogProduct,
  PublicUserCollectionItem,
  UserCollectionSummary,
} from "@package/services";
import {
  DEFAULT_LOCALE,
  type TranslationKey,
} from "@pocket-trash/localizations";
import { collectionStatusLabels } from "@/components/collection-item-status-fields";
import type { PublicCollectionOwnerWithItems } from "@/lib/catalog-api";
import {
  collectionFilterItem,
  filtersFromSearch,
  hasCatalogFilters,
  matchesCatalogFilters,
  parseCatalogFilterSearch,
} from "@/lib/catalog-filters";
import { formatCollectionMoney } from "@/lib/catalog-money";
import {
  type DirectorySearchState,
  rankedDirectoryIds,
} from "@/lib/directory-search";
import {
  copy,
  finishName,
  itemImage,
  materialLinks,
  owner,
  productHref,
  searchStatus,
  typeName,
} from "./catalog";
import {
  blocks,
  imageExpiry,
  imageSection,
  leadImage,
  link,
  type MarkdownImage,
  signedImageUrl,
  t,
  text,
  userText,
} from "./format";
import type { MarkdownMatch } from "./pages";

/**
 * Keeps an item only when a signed-out visitor may see it.
 *
 * The loaders already filter for a signed-out viewer; this guards the formatter too.
 *
 * @param item - Collection item.
 * @returns Whether the item is public.
 */
const isPublicItem = (item: PublicUserCollectionItem) =>
  item.approvalStatus === "approved" &&
  !item.isPrivate &&
  !item.isAdminPrivate &&
  !item.collectionIsPrivate;

/**
 * Builds a collection's address.
 *
 * @param userId - Owner's user ID.
 * @param collectionId - Collection ID.
 * @returns Site path.
 */
const collectionHref = (userId: number, collectionId: number) =>
  `/collections/${userId}/${collectionId}`;

/**
 * Lists the expiry of the lead images a list printed.
 *
 * @param images - Lead images.
 * @returns Expiry line, if any link was printed.
 */
const listExpiry = (images: readonly (MarkdownImage | null | undefined)[]) =>
  imageExpiry(
    images.map((image) => (image ? signedImageUrl(image.url) : undefined)),
  );

/**
 * Names a collection owner as the page does.
 *
 * @param owner - Owner's profile flag and username.
 * @param owner.isProfilePublic - Whether the profile is public.
 * @param owner.username - Username, if any.
 * @returns Username or the private-user label.
 */
const ownerName = (owner: {
  /** Whether the profile is public. */
  isProfilePublic: boolean;
  /** Username, if any. */
  username?: string | null;
}) =>
  owner.isProfilePublic
    ? text(owner.username ?? "")
    : t("web.profiles.privateUser");

/**
 * Lists collections with their item count, owner and cover image.
 *
 * @param entries - Collections and the owner name to print, if any.
 * @param counts - Public item count by collection ID.
 * @returns Markdown list lines.
 */
function collectionList(
  entries: readonly {
    /** Collection. */
    collection: UserCollectionSummary;
    /** Owner name to print, if any. */
    owner?: string;
  }[],
  counts: ReadonlyMap<number, number>,
) {
  return entries
    .map(({ collection, owner }) =>
      [
        `- ${link(collection.name, collectionHref(collection.ownerUserId, collection.id))}`,
        t("web.collections.directory.itemCount", {
          count: counts.get(collection.id) ?? 0,
        }),
        owner,
        leadImage(
          collection.coverImage ?? undefined,
          t("web.resources.detail.imageAlt", { name: collection.name }),
        ),
      ]
        .filter(Boolean)
        .join(" · "),
    )
    .join("\n");
}

/**
 * Counts public items by collection.
 *
 * @param items - Public items.
 * @returns Count by collection ID.
 */
function countByCollection(items: readonly PublicUserCollectionItem[]) {
  const counts = new Map<number, number>();
  for (const item of items)
    counts.set(item.collectionId, (counts.get(item.collectionId) ?? 0) + 1);
  return counts;
}

/** Data the `/collections` loader returns. */
type CollectionsData = {
  /** Ranked search matches. */
  directorySearch: DirectorySearchState;
  /** Owners with their public collections and items. */
  owners: PublicCollectionOwnerWithItems[];
};

/**
 * Collections directory: every public collection that matches the filters and search, newest first.
 *
 * @param match - Loaded route.
 * @returns Markdown.
 */
export function collectionsPage({ loaderData, search }: MarkdownMatch) {
  const data = loaderData as CollectionsData;
  const parsed = parseCatalogFilterSearch(
    (search ?? {}) as Record<string, unknown>,
  );
  const query = parsed.q ?? "";
  const filters = { ...filtersFromSearch(parsed), query: "" };
  const publicItems = data.owners.flatMap(({ items }) =>
    items.filter(isPublicItem),
  );
  const matching = new Set(
    publicItems
      .filter((item) =>
        matchesCatalogFilters(collectionFilterItem(item, publicItems), filters),
      )
      .map(({ collectionId }) => collectionId),
  );
  const rank = new Map(
    rankedDirectoryIds(
      data.directorySearch.items,
      new Set(["collection"]),
      new Set(["collection_item"]),
    ).map((id, index) => [id, index]),
  );
  const hasFilters = hasCatalogFilters(filters);
  const collections = data.owners
    .flatMap((owner) =>
      owner.collections
        .filter(
          (collection) => !collection.isPrivate && !collection.isAdminPrivate,
        )
        .map((collection) => ({ collection, owner })),
    )
    .filter(
      ({ collection }) =>
        (!hasFilters || matching.has(collection.id)) &&
        (!query.trim() || rank.has(collection.id)),
    )
    .sort((left, right) =>
      query.trim()
        ? (rank.get(left.collection.id) ?? Number.MAX_SAFE_INTEGER) -
          (rank.get(right.collection.id) ?? Number.MAX_SAFE_INTEGER)
        : new Date(right.collection.updatedAt).getTime() -
          new Date(left.collection.updatedAt).getTime(),
    );
  return blocks(
    `# ${t("web.navigation.collections")}`,
    searchStatus(query, data.directorySearch.status),
    t("web.search.resultsCount", { count: collections.length }),
    collections.length
      ? collectionList(
          collections.map(({ collection, owner }) => ({
            collection,
            owner: ownerName(owner),
          })),
          countByCollection(publicItems),
        )
      : t("web.collections.empty"),
    listExpiry(collections.map(({ collection }) => collection.coverImage)),
  );
}

/**
 * Owner page: the owner's public collections.
 *
 * @param match - Loaded route.
 * @returns Markdown.
 */
export function collectionOwnerPage({ loaderData }: MarkdownMatch) {
  const owner = loaderData as PublicCollectionOwnerWithItems;
  const items = owner.items.filter(isPublicItem);
  const collections = owner.collections.filter(
    (collection) => !collection.isPrivate && !collection.isAdminPrivate,
  );
  return blocks(
    `# ${ownerName(owner)}`,
    t("web.collections.directory.itemCount", { count: items.length }),
    owner.isProfilePublic &&
      owner.publishTrends &&
      owner.username &&
      link(
        t("web.userTrends.title" as TranslationKey),
        `/users/${encodeURIComponent(owner.username)}/trends`,
      ),
    collections.length
      ? collectionList(
          collections.map((collection) => ({ collection })),
          countByCollection(items),
        )
      : t("web.collections.empty"),
    listExpiry(collections.map((collection) => collection.coverImage)),
  );
}

/** Data the collection loader returns. */
type CollectionData = {
  /** The collection. */
  collection: UserCollectionSummary;
  /** Ranked search matches. */
  directorySearch: DirectorySearchState;
  /** Items in the collection. */
  items: PublicUserCollectionItem[];
  /** Whether the owner's profile is public. */
  ownerIsProfilePublic: boolean;
  /** Owner's username, which prints only for a public profile. */
  ownerUsername?: string | null;
};

/**
 * Collection page: the collection and its public items that match the filters and search.
 *
 * @param match - Loaded route.
 * @returns Markdown, or `undefined` for a private collection.
 */
export function collectionPage({ loaderData, search }: MarkdownMatch) {
  const data = loaderData as CollectionData;
  const { collection } = data;
  if (collection.isPrivate || collection.isAdminPrivate) return undefined;
  const parsed = parseCatalogFilterSearch(
    (search ?? {}) as Record<string, unknown>,
  );
  const query = parsed.q ?? "";
  const filters = { ...filtersFromSearch(parsed), query: "" };
  const visible = data.items.filter(isPublicItem);
  const rank = new Map(
    data.directorySearch.items
      .flatMap((result) =>
        result.kind === "collection_item" && result.parentId === collection.id
          ? [result.id]
          : [],
      )
      .map((id, index) => [id, index]),
  );
  const items = visible
    .filter(
      (item) =>
        matchesCatalogFilters(collectionFilterItem(item, visible), filters) &&
        (!query.trim() || rank.has(item.collectionItemId)),
    )
    .sort((left, right) =>
      query.trim()
        ? (rank.get(left.collectionItemId) ?? Number.MAX_SAFE_INTEGER) -
          (rank.get(right.collectionItemId) ?? Number.MAX_SAFE_INTEGER)
        : 0,
    );
  const owner =
    data.ownerUsername || !data.ownerIsProfilePublic
      ? t("web.collections.gallery.owner", {
          owner: ownerName({
            isProfilePublic: data.ownerIsProfilePublic,
            username: data.ownerUsername,
          }),
        })
      : undefined;
  return blocks(
    `# ${text(collection.name)}`,
    owner,
    t("web.collections.directory.itemCount", { count: visible.length }),
    userText(collection.description),
    imageSection(collection.coverImage ? [collection.coverImage] : [], () =>
      t("web.resources.detail.imageAlt", { name: collection.name }),
    ),
    searchStatus(query, data.directorySearch.status),
    `## ${t("web.collections.gallery.title")}`,
    t("web.search.resultsCount", { count: items.length }),
    items.length
      ? items
          .map((item) =>
            [
              `- ${link(item.displayName, `${collectionHref(item.ownerUserId, item.collectionId)}/${item.collectionItemId}`)}`,
              text(
                t("web.makers.productMakerAttribution", {
                  maker: item.makerName,
                  productType: typeName(item),
                }),
              ),
              leadImage(
                itemImage(item),
                t("web.resources.detail.imageAlt", { name: item.displayName }),
              ),
            ]
              .filter(Boolean)
              .join(" · "),
          )
          .join("\n")
      : t("web.collections.empty"),
    listExpiry(items.map(itemImage)),
  );
}

/** Data the collection item loader returns. */
type ItemData = {
  /** Installed spinner button, when public. */
  installedButton: PublicUserCollectionItem | null;
  /** Installed slider insert, when public. */
  installedInsert: PublicUserCollectionItem | null;
  /** Installed slider plate, when public. */
  installedPlate: PublicUserCollectionItem | null;
  /** The item. */
  item: PublicUserCollectionItem;
  /** The item's product, or `null` when the viewer may not see it. */
  product: CatalogProduct | null;
};

/**
 * Collection item page: details, public notes, prices and statuses, and every image.
 *
 * shortcut: slider setups, installed pen parts and refills are left out; add them when agents need them.
 *
 * @param match - Loaded route.
 * @returns Markdown, or `undefined` for a private item or one whose product is hidden.
 */
export function collectionItemPage({ loaderData }: MarkdownMatch) {
  const data = loaderData as ItemData;
  const { item, product } = data;
  // A hidden product means the item points at another user's private product: print nothing of it.
  if (!isPublicItem(item) || !product) return undefined;
  /**
   * Formats one labeled detail line.
   *
   * @param label - Label text.
   * @param value - Markdown value; empty values are skipped.
   * @returns List line, or `undefined`.
   */
  const detail = (label: string, value: string | false | null | undefined) =>
    value ? `- ${label}: ${value}` : undefined;
  /**
   * Links an installed component, when it is public.
   *
   * @param component - Installed item.
   * @returns Markdown link, or `undefined`.
   */
  const installed = (component: PublicUserCollectionItem | null) =>
    component && isPublicItem(component)
      ? link(
          component.displayName,
          `${collectionHref(component.ownerUserId, component.collectionId)}/${component.collectionItemId}`,
        )
      : undefined;
  const metadata = item.metadata;
  const statuses = metadata?.statuses.public ?? [];
  const notes = (metadata?.notes ?? [])
    .filter((note) => note.isPublic)
    .sort((left, right) => left.position - right.position);
  const paid = metadata?.pricePaid?.isPublic ? metadata.pricePaid : undefined;
  const collection = collectionHref(item.ownerUserId, item.collectionId);
  /**
   * Describes one of the item's images.
   *
   * @returns What the image shows.
   */
  const alt = () =>
    t("web.resources.detail.imageAlt", { name: item.displayName });
  return blocks(
    `# ${text(item.displayName)}`,
    [
      link(item.collectionName, collection),
      owner(item) &&
        t("web.collections.gallery.owner", { owner: owner(item) ?? "" }),
    ]
      .filter(Boolean)
      .join(" · "),
    (statuses.length > 0 || paid || notes.length > 0) &&
      blocks(
        `## ${t("web.collectionItemMetadata.title")}`,
        statuses.length > 0 &&
          statuses
            .map((status) => `- ${t(collectionStatusLabels[status])}`)
            .join("\n"),
        paid &&
          `${t("web.collectionItemMetadata.pricePaid")}: ${formatCollectionMoney(paid, DEFAULT_LOCALE)}`,
        ...notes.map((note) =>
          blocks(`### ${text(note.name)}`, userText(note.content)).trimEnd(),
        ),
      ).trimEnd(),
    [
      detail(copy("web.catalog.field.name"), text(item.name)),
      detail(t("web.catalog.field.productType"), text(typeName(item))),
      detail(
        t("web.catalog.field.maker"),
        link(item.makerName, `/makers/${item.makerSlug}`),
      ),
      detail(
        copy("web.collections.field.serialNumber"),
        item.serialNumber && text(item.serialNumber),
      ),
      detail(t("web.catalog.field.materials"), materialLinks(item.materials)),
      detail(
        t("web.catalog.field.finishOptions"),
        item.finishOption && text(finishName(item.finishOption)),
      ),
      item.productTypeSlug === "spinner" &&
        detail(
          t("web.catalog.field.button"),
          installed(data.installedButton) ??
            text(item.compatibleButtonName ?? t("web.catalog.defaultButton")),
        ),
      item.productTypeSlug === "spinner" &&
        detail(
          t("web.catalog.field.bearing"),
          item.bearing && text(item.bearing),
        ),
      detail(
        t("web.slider.component.installedPlate"),
        installed(data.installedPlate),
      ),
      detail(
        t("web.slider.component.installedInsert"),
        installed(data.installedInsert),
      ),
      detail(
        t("web.navigation.products"),
        link(product.name, productHref(product)),
      ),
    ]
      .filter(Boolean)
      .join("\n"),
    userText(item.description),
    imageSection(item.images, alt),
    imageSection(item.productImages, alt, t("web.navigation.products")),
  );
}

/**
 * Public user profile: the username, as the page shows.
 *
 * @param match - Loaded route.
 * @returns Markdown.
 */
export function userProfilePage({ loaderData }: MarkdownMatch) {
  const { username } = loaderData as {
    /** Profile username. */
    username: string;
  };
  return blocks(`# ${text(username)}`);
}
