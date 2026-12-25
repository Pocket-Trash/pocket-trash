import type { PublicMakerDetail } from "@package/services";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MakerDetailPage } from "./maker-detail-page";

/** Properties for the test application shell. */
interface TestAppShellProps {
  /** Nested page content. */
  children: React.ReactNode;
}

/** One image group supplied to the test gallery. */
interface TestImageGroup {
  /** Images in the group. */
  images: unknown[];
}

/** Properties for the test image gallery. */
interface TestImageGalleryProps {
  /** Image groups to summarize. */
  groups: TestImageGroup[];
}

/** Properties for the test Markdown renderer. */
interface TestMarkdownProps {
  /** Markdown source. */
  markdown: string;
}

vi.mock("@tanstack/react-router", () => ({
  /**
   * Renders route links as anchors for static tests.
   *
   * @param root0 - Test link properties.
   * @param root0.children - Linked content.
   * @param root0.search - Route search, as a query string.
   * @param root0.to - Route destination.
   * @returns A static route anchor.
   */
  Link: ({
    children,
    search,
    to,
  }: {
    /** Linked content. */
    children: React.ReactNode;
    /** Route search. */
    search?: Record<string, string | number>;
    /** Route destination. */
    to: string;
  }) => (
    <a
      href={
        search
          ? `${to}?${new URLSearchParams(Object.entries(search).map(([key, value]) => [key, String(value)]))}`
          : to
      }
    >
      {children}
    </a>
  ),
  /**
   * Supplies a navigation stub to unrelated imported catalog pages.
   *
   * @returns A navigation spy.
   */
  useNavigate: () => vi.fn(),
}));

vi.mock("@/components/app-shell", () => ({
  /**
   * Renders only page content in maker detail tests.
   *
   * @param root0 - Test shell properties.
   * @param root0.children - Nested page content.
   * @returns The nested page content.
   */
  AppShell: ({ children }: TestAppShellProps) => <>{children}</>,
}));

vi.mock("@/components/image-gallery", () => ({
  /**
   * Renders deterministic gallery metadata.
   *
   * @param root0 - Test gallery properties.
   * @param root0.groups - Image groups to summarize.
   * @returns Deterministic image-count metadata.
   */
  ImageGallery: ({ groups }: TestImageGalleryProps) => (
    <div data-image-count={groups.flatMap(({ images }) => images).length} />
  ),
}));

vi.mock("@/components/markdown-content", () => ({
  /**
   * Renders deterministic Markdown source.
   *
   * @param root0 - Test Markdown properties.
   * @param root0.markdown - Markdown source.
   * @returns Deterministic Markdown metadata.
   */
  MarkdownContent: ({ markdown }: TestMarkdownProps) => (
    <div data-markdown={markdown} />
  ),
}));

vi.mock("@/providers/locale-provider", () => ({
  /**
   * Returns the test locale.
   *
   * @returns Locale context value.
   */
  useLocale: () => ({ locale: "en-US" }),
}));

vi.mock("@/lib/catalog-copy", () => ({
  /**
   * Returns localization keys for deterministic assertions.
   *
   * @returns Deterministic translation formatter.
   */
  useCatalogCopy: () => testCatalogCopy,
}));

/**
 * Returns a localization key, followed by the address when one is given.
 * A logo's alt text is followed by the maker's name.
 *
 * @param key - Translation key.
 * @param values - Placeholder values.
 * @returns The key, with the address or logo name appended when given.
 */
function testCatalogCopy(
  key: string,
  values: Readonly<Record<string, unknown>> = {},
) {
  if (key === "web.makers.logoAlt") return `${key}: ${values.name}`;
  return values.address ? `${key}: ${values.address}` : key;
}

describe("MakerDetailPage", () => {
  it("omits absent optional profile regions and renders related empty states", () => {
    const html = renderToStaticMarkup(
      <MakerDetailPage
        collectionItemsPage={0}
        maker={maker()}
        onCollectionItemsPageChange={vi.fn()}
        onProductsPageChange={vi.fn()}
        productsPage={0}
      />,
    );

    expect(html).not.toContain("data-image-count");
    expect(html).not.toContain("data-markdown");
    expect(html).not.toContain('target="_blank"');
    expect(html).toContain("web.makers.noProducts");
    expect(html).toContain("web.makers.noCollectionItems");
    expect(html).not.toContain("web.makers.location");
  });

  it("shows the maker's address", () => {
    const html = renderToStaticMarkup(
      <MakerDetailPage
        collectionItemsPage={0}
        maker={{
          ...maker(),
          location: {
            city: "Mount Maunganui",
            countryCode: "NZ",
            latitude: -37.64,
            longitude: 176.19,
            postalCode: null,
            region: "Bay of Plenty",
            street: null,
          },
        }}
        onCollectionItemsPageChange={vi.fn()}
        onProductsPageChange={vi.fn()}
        productsPage={0}
      />,
    );

    expect(html).toContain(
      "web.makers.location: Mount Maunganui, Bay of Plenty, New Zealand",
    );
    expect(html).not.toContain("web.makers.viewOnMap");
  });

  it("links a located maker to its spot on the map while the map is on", () => {
    const located = {
      ...maker(),
      location: {
        city: "Mount Maunganui",
        countryCode: "NZ",
        latitude: -37.64,
        longitude: 176.19,
        postalCode: null,
        region: null,
        street: null,
      },
    };
    /**
     * Renders the page with the map flag set.
     *
     * @param page - The maker.
     * @returns Static markup.
     */
    const render = (page: typeof located | ReturnType<typeof maker>) =>
      renderToStaticMarkup(
        <MakerDetailPage
          collectionItemsPage={0}
          mapEnabled
          maker={page}
          onCollectionItemsPageChange={vi.fn()}
          onProductsPageChange={vi.fn()}
          productsPage={0}
        />,
      );

    expect(render(located)).toContain(
      '<a href="/makers/map?lat=-37.64&amp;lng=176.19&amp;z=8">web.makers.viewOnMap</a>',
    );
    expect(render(maker())).not.toContain("web.makers.viewOnMap");
  });

  it.each([
    {
      expected: [["https://cdn.test/light.png", ""]],
      logo: { dark: null, light: logo("light") },
      name: "one logo, shown in both themes",
    },
    {
      expected: [
        ["https://cdn.test/light.png", "dark:hidden"],
        ["https://cdn.test/dark.png", "hidden dark:block"],
      ],
      logo: { dark: logo("dark"), light: logo("light") },
      name: "a logo for each theme",
    },
  ])("shows $name", ({ expected, logo }) => {
    const html = renderToStaticMarkup(
      <MakerDetailPage
        collectionItemsPage={0}
        maker={{ ...maker(), logo }}
        onCollectionItemsPageChange={vi.fn()}
        onProductsPageChange={vi.fn()}
        productsPage={0}
      />,
    );
    const images = [...html.matchAll(/<img[^>]*>/g)].map(([tag]) => tag);

    expect(images).toHaveLength(expected.length);
    for (const [index, [src, theme]] of expected.entries()) {
      expect(images[index]).toContain(`src="${src}"`);
      expect(images[index]).toContain('alt="web.makers.logoAlt: Maker"');
      expect(images[index]).toContain('width="180"');
      expect(images[index]).toContain('height="64"');
      expect(images[index]?.includes("dark:")).toBe(theme !== "");
      if (theme) expect(images[index]).toContain(theme);
    }
  });

  it("renders active images, Markdown, and a safe external website link", () => {
    const html = renderToStaticMarkup(
      <MakerDetailPage
        collectionItemsPage={0}
        maker={{
          ...maker(),
          description: "Maker **story**",
          images: [
            {
              contentType: "image/png",
              createdAt: new Date(0),
              deletedAt: null,
              deletedByClerkId: null,
              deletedByRole: null,
              fileName: "maker.png",
              id: 1,
              objectPath: "makers/maker.png",
              position: 0,
              size: 12,
              url: "https://cdn.test/maker.png",
            },
          ],
          rootUrl: "https://maker.test",
        }}
        onCollectionItemsPageChange={vi.fn()}
        onProductsPageChange={vi.fn()}
        productsPage={0}
      />,
    );

    expect(html).toContain('data-image-count="1"');
    expect(html).toContain('data-markdown="Maker **story**"');
    expect(html).toContain('href="https://maker.test"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("lists the main website, other websites, then social links", () => {
    const html = renderToStaticMarkup(
      <MakerDetailPage
        collectionItemsPage={0}
        maker={{
          ...maker(),
          links: [
            {
              kind: "instagram",
              label: null,
              url: "https://www.instagram.com/maker/",
            },
            { kind: "website", label: "Shop", url: "https://shop.maker.test" },
          ],
          rootUrl: "https://maker.test/",
        }}
        onCollectionItemsPageChange={vi.fn()}
        onProductsPageChange={vi.fn()}
        productsPage={0}
      />,
    );
    const order = ["maker.test<", ">Shop<", "instagram.com/maker<"].map(
      (text) => html.indexOf(text),
    );

    expect(html).toContain("web.makers.contactAndLinks");
    expect(order.every((index) => index > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).toContain("web.makers.linkKind.instagram");
    expect(html).not.toContain(">https://");
  });
});

/**
 * Creates a 180 by 64 logo fixture.
 *
 * @param theme - Theme the logo is for, used in its URL.
 * @returns A maker logo.
 */
function logo(theme: "dark" | "light") {
  return {
    height: 64,
    objectPath: `images/makers/1/${theme}.png`,
    url: `https://cdn.test/${theme}.png`,
    width: 180,
  };
}

/**
 * Creates an empty public maker detail fixture.
 *
 * @returns Public maker detail without optional profile data.
 */
function maker(): PublicMakerDetail {
  return {
    collectionItems: [],
    description: null,
    id: 1,
    images: [],
    links: [],
    logo: { dark: null, light: null },
    phone: null,
    location: null,
    name: "Maker",
    products: [],
    rootUrl: null,
    slug: "maker",
  };
}
