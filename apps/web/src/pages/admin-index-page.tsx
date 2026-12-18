import {
  faBell,
  faBoxesStacked,
  faComputerMouseScrollwheel,
  faGear,
  faIndustry,
  faMessage,
  faMessagePlus,
  faShieldCheck,
  faSliders,
  faUsers,
} from "@awesome.me/kit-64c2f1f813/icons/classic/light";
import { useAuth } from "@clerk/tanstack-react-start";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { hasPermission, normalizeActor } from "@package/services/authorization";
import {
  formatTranslation,
  type TranslationKey,
} from "@pocket-trash/localizations";
import { Link } from "@tanstack/react-router";
import { AdminPageShell } from "@/components/admin-page-shell";
import { useLocale } from "@/providers/locale-provider";

/**
 * Renders the permission-filtered administrator landing page.
 *
 * @returns Administrator navigation cards.
 */
export function AdminIndexPage() {
  const { sessionClaims, userId } = useAuth();
  const actor = userId ? normalizeActor(userId, sessionClaims) : undefined;
  const canManageProducts = hasPermission(actor, "products.manage");
  const { locale } = useLocale();
  /** Formats administrator copy for the active locale.
   *
   * @param key - Translation key to format.
   * @returns Localized administrator copy.
   */
  const t = (key: TranslationKey) => formatTranslation(key, {}, locale);
  const feedbackLink = {
    icon: faMessage,
    label: t("web.feedback.title"),
    to: "/admin/feedback" as const,
  };
  const notificationsLink = {
    icon: faBell,
    label: t("web.admin.notifications.title"),
    to: "/notifications" as const,
  };
  const sendNotificationLink = {
    icon: faMessagePlus,
    label: t("web.admin.hub.sendNotification"),
    to: "/admin/notifications/send" as const,
  };
  const auditLink = {
    icon: faComputerMouseScrollwheel,
    label: t("web.admin.audit.title"),
    to: "/admin/audit" as const,
  };
  const usersLink = {
    icon: faUsers,
    label: t("web.admin.users.title"),
    to: "/admin/users" as const,
  };
  const materialsLink = {
    icon: faBoxesStacked,
    label: t("web.admin.hub.materials"),
    to: "/admin/materials" as const,
  };
  const makersLink = {
    icon: faIndustry,
    label: t("web.admin.makers.title"),
    to: "/admin/makers" as const,
  };
  const magnetPresetsLink = {
    icon: faSliders,
    label: t("web.slider.magnet.presets" as TranslationKey),
    to: "/admin/slider-magnet-presets" as const,
  };
  const configLink = {
    icon: faGear,
    label: t("web.admin.config.title"),
    to: "/admin/config" as const,
  };
  const primaryLinks = [
    ...(canManageProducts ? [configLink] : []),
    ...(canManageProducts ? [makersLink] : []),
    ...(canManageProducts ? [magnetPresetsLink] : []),
    ...(hasPermission(actor, "users.manage") ? [usersLink] : []),
    ...(hasPermission(actor, "audit.read") ? [auditLink] : []),
    ...(canManageProducts ? [materialsLink] : []),
    ...(hasPermission(actor, "feedback.manage") ? [feedbackLink] : []),
    ...(hasPermission(actor, "feedback.manage") ||
    hasPermission(actor, "resources.manage")
      ? [notificationsLink]
      : []),
    ...(hasPermission(actor, "notifications.send")
      ? [sendNotificationLink]
      : []),
  ];

  return (
    <AdminPageShell title={t("web.admin.hub.title")}>
      <main
        aria-label={t("web.admin.hub.description")}
        className="grid content-start gap-4 p-4 md:p-6"
      >
        <div className="flex items-center gap-3">
          <FontAwesomeIcon
            aria-hidden="true"
            className="size-6"
            icon={faShieldCheck}
          />
          <p className="m-0 text-sm text-muted-foreground">
            {t("web.admin.hub.description")}
          </p>
        </div>
        <div className="grid w-full max-w-2xl gap-3 sm:grid-cols-2">
          {primaryLinks.map(({ icon, label, to }) => (
            <Link
              className="flex items-center gap-3 rounded-xl border border-border bg-card p-5 text-card-foreground hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              key={to}
              to={to}
            >
              <FontAwesomeIcon
                aria-hidden="true"
                className="size-5"
                icon={icon}
              />
              <span className="font-semibold">{label}</span>
            </Link>
          ))}
        </div>
      </main>
    </AdminPageShell>
  );
}
