/** @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "./app-shell";

/** Route and locale state that each test controls. */
const harness = vi.hoisted(() => ({
  reloadOnLocaleChange: false,
  setLocale: vi.fn<(locale: string) => Promise<boolean>>(),
}));

vi.mock("@clerk/tanstack-react-start", () => ({
  /**
   * Returns a loaded, signed-out authentication state.
   *
   * @returns The authentication state consumed by the shell.
   */
  useAuth: () => ({ isLoaded: true, isSignedIn: false }),
}));

vi.mock("@tanstack/react-router", () => ({
  /**
   * Renders router links as plain anchors.
   *
   * @param input - Link rendering input.
   * @param input.children - Link contents.
   * @returns A plain anchor targeting the test root.
   */
  Link: ({
    children,
  }: {
    /** Link contents. */
    children: React.ReactNode;
  }) => <a href="/">{children}</a>,
  /**
   * Selects from one route match carrying the test's static data.
   *
   * @param options - Match selection options.
   * @param options.select - Selector applied to the matches.
   * @returns The selected value.
   */
  useMatches: ({
    select,
  }: {
    /**
     * Selector applied to the matches.
     *
     * @param matches - Active route matches.
     * @returns The selected value.
     */
    select: (
      matches: {
        /** Route static data. */
        staticData: {
          /** Whether the route reloads after a language change. */
          reloadOnLocaleChange?: boolean;
        };
      }[],
    ) => boolean;
  }) =>
    select([
      {
        staticData: { reloadOnLocaleChange: harness.reloadOnLocaleChange },
      },
    ]),
}));

vi.mock("@/components/language-select", () => ({
  /**
   * Renders a button that selects Spanish.
   *
   * @param props - Language selector props.
   * @param props.onLocaleChange - Receives the selected locale.
   * @returns The test language control.
   */
  LanguageSelect: ({
    onLocaleChange,
  }: {
    /**
     * Receives the selected locale.
     *
     * @param locale - Selected locale.
     */
    onLocaleChange: (locale: string) => void;
  }) => (
    <button onClick={() => onLocaleChange("es-MX")} type="button">
      Español
    </button>
  ),
}));

vi.mock("@/components/theme-toggle", () => ({
  /**
   * Renders nothing in place of the theme toggle.
   *
   * @returns Nothing.
   */
  ThemeToggle: () => null,
}));

vi.mock("@/components/user-menu", () => ({
  /**
   * Renders nothing in place of the account menu.
   *
   * @returns Nothing.
   */
  UserMenu: () => null,
}));

vi.mock("@/components/notification-bell", () => ({
  /**
   * Renders nothing in place of the notification bell.
   *
   * @returns Nothing.
   */
  NotificationBell: () => null,
}));

vi.mock("@/components/global-search", () => ({
  /**
   * Renders nothing in place of global search.
   *
   * @returns Nothing.
   */
  GlobalSearch: () => null,
}));

vi.mock("@/providers/locale-provider", () => ({
  /**
   * Returns English locale state with the test's setter.
   *
   * @returns Locale state consumed by the shell.
   */
  useLocale: () => ({ locale: "en-US", setLocale: harness.setLocale }),
  /**
   * Provides the optional locale consumed by the header.
   *
   * @returns The test locale.
   */
  useOptionalLocale: () => "en-US",
}));

describe("AppShell language switch", () => {
  let root: Root;
  let reload: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  /**
   * Renders the shell and selects Spanish.
   *
   * @param options - Test route and save outcome.
   * @param options.reloadOnLocaleChange - Whether the route asks for a reload.
   * @param options.saved - Whether the account saves the locale.
   */
  async function switchToSpanish({
    reloadOnLocaleChange,
    saved,
  }: {
    /** Whether the route asks for a reload. */
    reloadOnLocaleChange: boolean;
    /** Whether the account saves the locale. */
    saved: boolean;
  }) {
    harness.reloadOnLocaleChange = reloadOnLocaleChange;
    harness.setLocale.mockResolvedValue(saved);
    await act(async () => {
      root.render(
        <AppShell title="Account">
          <main>content</main>
        </AppShell>,
      );
    });
    await act(async () => {
      document.querySelector("button")?.click();
    });
    expect(harness.setLocale).toHaveBeenCalledWith("es-MX");
  }

  it("reloads once the locale saves on a page that asks for it", async () => {
    await switchToSpanish({ reloadOnLocaleChange: true, saved: true });
    expect(reload).toHaveBeenCalledOnce();
  });

  it("keeps the page when the locale save fails", async () => {
    await switchToSpanish({ reloadOnLocaleChange: true, saved: false });
    expect(reload).not.toHaveBeenCalled();
  });

  it("keeps other pages when the language changes", async () => {
    await switchToSpanish({ reloadOnLocaleChange: false, saved: true });
    expect(reload).not.toHaveBeenCalled();
  });
});
