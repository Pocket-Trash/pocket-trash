import {
  faChevronRight,
  faHouse,
} from "@awesome.me/kit-64c2f1f813/icons/classic/light";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { DEFAULT_LOCALE, formatTranslation } from "@pocket-trash/localizations";
import { Link, useMatches } from "@tanstack/react-router";
import type React from "react";
import { GlobalSearch } from "@/components/global-search";
import { LanguageSelect } from "@/components/language-select";
import { NotificationBell } from "@/components/notification-bell";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserMenu } from "@/components/user-menu";
import { cn } from "@/lib/utils";
import { useLocale, useOptionalLocale } from "@/providers/locale-provider";

/** Content and navigation rendered by the shared application shell. */
export type AppShellProps = {
  /** Optional breadcrumb links shown above the page title. */
  breadcrumbItems?: Array<
    | {
        /** Breadcrumb label. */
        label: string;
        /** Supported static destination for this breadcrumb. */
        to?:
          | "/admin"
          | "/admin/config"
          | "/admin/feedback"
          | "/admin/materials"
          | "/admin/makers"
          | "/admin/trash"
          | "/collections"
          | "/changelog"
          | "/help"
          | "/materials"
          | "/makers"
          | "/products"
          | "/notifications"
          | "/user"
          | "/user/account"
          | "/user/api-keys"
          | "/user/collections"
          | "/user/trends";
      }
    | {
        /** General material breadcrumb label. */
        label: string;
        /** Stable parent material slug. */
        params: { /** Parent material route slug. */ materialSlug: string };
        /** General material destination. */
        to: "/materials/$materialSlug";
      }
    | {
        /** Breadcrumb label. */
        label: string;
        /** Parameters for the user collection route. */
        params: {
          /** Numeric collection owner identifier. */
          userId: number;
        };
        /** User collection destination. */
        to: "/collections/$userId";
      }
  >;
  /** Page content rendered below the shared header. */
  children: React.ReactNode;
  /** Whether to constrain the shell to the application container width. @default true */
  contained?: boolean;
  /** Optional controls rendered at the end of the page header. */
  headerActions?: React.ReactNode;
  /** Optional supporting page metadata rendered with the header. */
  meta?: React.ReactNode;
  /** Whether provider-dependent language, theme, and account controls render. @default true */
  showControls?: boolean;
  /** Current page title. */
  title: string;
};

/**
 * Renders the shared page header, breadcrumbs, controls, and content region.
 *
 * @param props - App shell properties.
 * @param props.breadcrumbItems - Breadcrumbs preceding the current page. Defaults to none.
 * @param props.children - Page content rendered below the header.
 * @param props.contained - Whether to constrain the shell width. Defaults to `true`.
 * @param props.headerActions - Optional controls rendered at the end of the header.
 * @param props.meta - Optional supporting page metadata.
 * @param props.showControls - Whether provider-dependent header controls render. Defaults to `true`.
 * @param props.title - Current page title.
 * @returns The shared application page layout.
 * @throws {Error} If header controls are enabled without their required providers.
 */
export function AppShell({
  breadcrumbItems = [],
  children,
  contained = true,
  headerActions,
  meta,
  showControls = true,
  title,
}: AppShellProps) {
  const locale = useOptionalLocale() ?? DEFAULT_LOCALE;
  const siteName = formatTranslation("web.site.name", {}, locale);

  return (
    <div
      className={cn(
        "flex flex-1 flex-col bg-background text-foreground",
        contained && "container mx-auto",
      )}
    >
      <header className="relative sticky top-0 z-30 flex flex-wrap items-start gap-x-4 gap-y-3 border-b border-border bg-background/90 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 backdrop-blur">
        <div className="min-w-0 flex-1">
          <h1 className="m-0 text-lg font-bold tracking-[0.5px]">
            <Link className="hover:text-primary" to="/">
              {siteName}
            </Link>
          </h1>
          {title !== siteName ? (
            <nav className="mt-1 flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
              <Link
                aria-label={siteName}
                className="shrink-0 rounded-sm p-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                to="/"
              >
                <FontAwesomeIcon
                  aria-hidden="true"
                  className="size-3.5"
                  icon={faHouse}
                />
              </Link>
              {breadcrumbItems.map((item, index) => (
                <span className="contents" key={`${item.label}-${index}`}>
                  <FontAwesomeIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0"
                    icon={faChevronRight}
                  />
                  {item.to === "/collections/$userId" ? (
                    <Link
                      className="truncate hover:text-foreground"
                      params={item.params}
                      to={item.to}
                    >
                      {item.label}
                    </Link>
                  ) : item.to === "/materials/$materialSlug" ? (
                    <Link
                      activeOptions={{ exact: true }}
                      className="truncate hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      params={item.params}
                      search={{ productsPage: 1, collectionItemsPage: 1 }}
                      to={item.to}
                    >
                      {item.label}
                    </Link>
                  ) : item.to ? (
                    <Link
                      className="truncate hover:text-foreground"
                      to={item.to}
                    >
                      {item.label}
                    </Link>
                  ) : (
                    <span className="truncate">{item.label}</span>
                  )}
                </span>
              ))}
              <FontAwesomeIcon
                aria-hidden="true"
                className="size-3.5 shrink-0"
                icon={faChevronRight}
              />
              <span aria-current="page" className="truncate text-foreground">
                {title}
              </span>
            </nav>
          ) : null}
        </div>
        {showControls ? <AppShellControls /> : null}
        {meta || headerActions ? (
          <div className="flex w-full flex-wrap items-center gap-3">
            {meta ? (
              <span className="text-sm text-muted-foreground">{meta}</span>
            ) : null}
            {headerActions ? (
              <div className="ml-auto flex flex-1 flex-wrap items-center justify-end gap-2">
                {headerActions}
              </div>
            ) : null}
          </div>
        ) : null}
      </header>
      <div
        className={cn(
          "flex flex-1 flex-col",
          contained && "[&>*]:mx-auto [&>*]:w-full",
        )}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * Renders header controls backed by authentication, locale, and theme providers.
 *
 * @returns The shared language, theme, and account controls.
 * @throws {Error} When a required provider is unavailable.
 */
function AppShellControls() {
  const { locale, setLocale } = useLocale();
  const reloadOnLocaleChange = useMatches({
    /**
     * Checks whether any active route reloads after a language change.
     *
     * @param matches - Active route matches.
     * @returns Whether the page reloads once a new locale saves.
     */
    select: (matches) =>
      matches.some((match) => match.staticData.reloadOnLocaleChange),
  });
  return (
    <div className="ml-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-2">
      <LanguageSelect
        className="w-[9.5rem] max-sm:w-[8.5rem]"
        locale={locale}
        onLocaleChange={(next) => {
          void setLocale(next).then((saved) => {
            // shortcut: a second switch sent before the first save returns is lost to the reload; queue saves if users hit it.
            if (saved && reloadOnLocaleChange) window.location.reload();
          });
        }}
      />
      <ThemeToggle />
      <NotificationBell />
      <UserMenu />
      <GlobalSearch />
    </div>
  );
}
