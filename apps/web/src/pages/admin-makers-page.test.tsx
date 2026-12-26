import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AdminMakerFormPage, AdminMakersPage } from "./admin-makers-page";

vi.mock("@clerk/tanstack-react-start", () => ({
  /**
   * Returns a stable authentication test double.
   *
   * @returns Authentication token helper.
   */
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue("token") }),
}));

vi.mock("@pocket-trash/localizations", () => ({
  SUPPORTED_LOCALES: ["en-US", "es-MX"],
  /**
   * Returns the localization key as stable test copy.
   *
   * @param key - Localization key.
   * @returns The unchanged key.
   */
  formatTranslation: (key: string) => key,
}));

vi.mock("@tanstack/react-router", () => ({
  /**
   * Renders a plain anchor for route links.
   *
   * @param props - Anchor properties.
   * @returns A plain anchor element.
   */
  Link: (props: React.ComponentProps<"a">) => {
    const { children, ...anchorProps } = props;
    return <a {...anchorProps}>{children}</a>;
  },
  /**
   * Returns a navigation spy.
   *
   * @returns A navigation spy.
   */
  useNavigate: () => vi.fn(),
}));

vi.mock("@/components/admin-page-shell", () => ({
  /**
   * Renders only the administration page content.
   *
   * @param props - Shell properties.
   * @returns The shell children.
   */
  AdminPageShell: (props: {
    /** Shell content. */
    children: React.ReactNode;
  }) => <>{props.children}</>,
}));

vi.mock("@/components/catalog-markdown-editor", () => ({
  /**
   * Renders a labelled textarea in place of the visual Markdown editor.
   *
   * @param props - Editor properties.
   * @returns A labelled textarea.
   */
  CatalogMarkdownEditor: (props: {
    /** Initial field value. */
    defaultValue?: string;
    /** Field identifier. */
    id: string;
    /** Field label. */
    label: string;
  }) => (
    <textarea
      defaultValue={props.defaultValue}
      id={props.id}
      title={props.label}
    />
  ),
}));

vi.mock("@/providers/locale-provider", () => ({
  /**
   * Returns a fixed English locale.
   *
   * @returns The English locale.
   */
  useLocale: () => ({ locale: "en-US" }),
}));

describe("maker administration pages", () => {
  it("renders maker profiles with stable edit destinations", () => {
    const html = renderToStaticMarkup(
      <AdminMakersPage
        makers={[
          {
            description: null,
            id: 1000,
            images: [],
            links: [],
            logo: { dark: null, light: null },
            phone: null,
            location: null,
            name: "Autmog",
            rootUrl: "https://autmog.com",
            slug: "autmog",
          },
        ]}
      />,
    );

    expect(html).toContain("Autmog");
    expect(html).toContain("autmog");
    expect(html).toContain("web.action.addMaker");
    expect(html).toContain('aria-label="web.admin.makers.editMaker"');
    expect(html).toContain("web.admin.makers.imagesEmpty");
  });

  it("keeps the persisted slug read-only while editing a renamed maker", () => {
    const html = renderToStaticMarkup(
      <AdminMakerFormPage
        maker={{
          description: "Profile",
          id: 1000,
          images: [],
          links: [],
          logo: { dark: null, light: null },
          phone: null,
          location: null,
          name: "Renamed Autmog",
          rootUrl: null,
          slug: "autmog",
        }}
      />,
    );

    expect(html).toContain('value="Renamed Autmog"');
    expect(html).toContain('value="autmog"');
    expect(html).toContain("readOnly");
    expect(html).toContain("Profile");
  });

  it("previews a single saved logo on both themes' cards", () => {
    const html = renderToStaticMarkup(
      <AdminMakerFormPage
        maker={{
          description: null,
          id: 7,
          images: [],
          links: [],
          location: null,
          logo: {
            dark: null,
            light: {
              height: 64,
              objectPath: "images/makers/7/light.png",
              url: "https://cdn.test/light.png",
              width: 180,
            },
          },
          name: "Maker",
          phone: null,
          rootUrl: null,
          slug: "maker",
        }}
      />,
    );

    for (const theme of ["light", "dark"])
      expect(html).toMatch(
        new RegExp(
          `<div class="${theme} [^"]*bg-card[^"]*"><img[^>]*src="https://cdn.test/light.png"`,
        ),
      );
  });

  it("renders active and archived maker-image controls", () => {
    const html = renderToStaticMarkup(
      <AdminMakerFormPage
        maker={{
          description: null,
          id: 1000,
          links: [],
          logo: { dark: null, light: null },
          phone: null,
          location: null,
          images: [
            {
              contentType: "image/png",
              createdAt: new Date("2026-01-01"),
              deletedAt: null,
              deletedByClerkId: null,
              deletedByRole: null,
              fileName: "lead.png",
              id: 1001,
              objectPath: "makers/1000/lead.png",
              position: 0,
              size: 10,
              url: "https://cdn.test/lead.png",
            },
            {
              contentType: "image/png",
              createdAt: new Date("2026-01-02"),
              deletedAt: new Date("2026-01-03"),
              deletedByClerkId: "admin",
              deletedByRole: "admin",
              fileName: "archived.png",
              id: 1002,
              objectPath: "makers/1000/archived.png",
              position: 1,
              size: 10,
              url: "https://cdn.test/archived.png",
            },
          ],
          name: "Autmog",
          rootUrl: null,
          slug: "autmog",
        }}
      />,
    );

    expect(html).toContain("lead.png");
    expect(html).toContain("archived.png");
    expect(html).toContain("web.resources.action.delete");
    expect(html).toContain("web.resources.action.restore");
  });
});
