import {
  faArrowDown,
  faArrowRotateLeft,
  faArrowUp,
  faIndustry,
  faPencil,
  faTrash,
} from "@awesome.me/kit-64c2f1f813/icons/classic/light";
import { useAuth } from "@clerk/tanstack-react-start";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { CatalogImage, CatalogMaker } from "@package/services";
import {
  maxImageBytes,
  maxImageSessionBytes,
  maxImageSessionFiles,
} from "@package/services/constants";
import {
  detectMakerLinkKind,
  type MakerLinkKind,
  makerLinkKinds,
  maxMakerLinkLabelLength,
  maxMakerLinks,
} from "@package/services/maker-links";
import { countryCodes } from "@package/services/maker-location";
import {
  formatTranslation,
  type SupportedLocale,
  type TranslationKey,
} from "@pocket-trash/localizations";
import { useForm, useStore } from "@tanstack/react-form";
import { Link, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useCallback, useMemo, useRef } from "react";
import { toast } from "sonner";
import { type EffectEntity, useEffectReducer } from "use-effect-reducer";
import type { z } from "zod";
import { AdminPageShell } from "@/components/admin-page-shell";
import { CatalogMarkdownEditor } from "@/components/catalog-markdown-editor";
import { FileDropInput } from "@/components/resource-file-input";
import { Button, buttonVariants } from "@/components/ui/button";
import { CatalogCombobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import {
  makerProfileSchema,
  productSlugPreview,
  restoreCatalogImage,
  saveAdminMaker,
  softDeleteCatalogImage,
} from "@/lib/catalog-api";
import { getImageUploadGuidance } from "@/lib/help-content";
import {
  formatMiB,
  type ImageUploadError,
  uploadImages,
} from "@/lib/upload-sessions";
import { cn } from "@/lib/utils";
import { useLocale } from "@/providers/locale-provider";

/** Maker directory page properties. */
interface AdminMakersPageProperties {
  /** Name-sorted maker profiles available to the administrator. */
  makers: CatalogMaker[];
}

/** Maker form page properties. */
interface AdminMakerFormPageProperties {
  /** Existing maker profile, or `undefined` for creation. */
  maker?: CatalogMaker;
}

/**
 * Renders the maker administration directory.
 *
 * @param props - Maker directory properties.
 * @param props.makers - Name-sorted maker profiles available to the administrator.
 * @returns The maker administration page.
 */
export function AdminMakersPage({ makers }: AdminMakersPageProperties) {
  const { locale } = useLocale();
  /**
   * Formats maker-administration copy for the active locale.
   *
   * @param key - Localization key.
   * @param values - Translation interpolation values.
   * @returns Localized maker-administration copy.
   */
  const t = (
    key: TranslationKey,
    values: Readonly<Record<string, unknown>> = {},
  ) => formatTranslation(key, values, locale);

  return (
    <AdminPageShell section="makers" title={t("web.admin.makers.title")}>
      <main className="grid content-start gap-5 p-4 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <h1 className="m-0 text-2xl font-semibold">
              {t("web.admin.makers.title")}
            </h1>
            <p className="m-0 text-sm text-muted-foreground">
              {t("web.admin.makers.description")}
            </p>
          </div>
          <Link className={buttonVariants()} to="/admin/makers/add">
            {t("web.action.addMaker")}
          </Link>
        </div>
        {makers.length ? (
          <ul className="grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {makers.map((maker) => (
              <li
                className="grid gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground"
                key={maker.id}
              >
                {maker.images.find(({ deletedAt }) => !deletedAt) ? (
                  <img
                    alt={maker.name}
                    className="aspect-[4/3] w-full rounded-md object-cover"
                    src={maker.images.find(({ deletedAt }) => !deletedAt)?.url}
                  />
                ) : (
                  <div className="grid aspect-[4/3] place-items-center rounded-md bg-muted text-muted-foreground">
                    <FontAwesomeIcon
                      aria-hidden="true"
                      className="size-8"
                      icon={faIndustry}
                    />
                    <span className="sr-only">
                      {t("web.admin.makers.imagesEmpty")}
                    </span>
                  </div>
                )}
                <div className="flex items-start gap-3">
                  <FontAwesomeIcon
                    aria-hidden="true"
                    className="mt-0.5 size-5"
                    icon={faIndustry}
                  />
                  <div className="min-w-0 flex-1">
                    <h2 className="m-0 truncate text-base font-semibold">
                      {maker.name}
                    </h2>
                    <p className="m-0 truncate text-xs text-muted-foreground">
                      {maker.slug}
                    </p>
                  </div>
                </div>
                <Link
                  aria-label={t("web.admin.makers.editMaker", {
                    name: maker.name,
                  })}
                  className={cn(
                    buttonVariants({ variant: "outline" }),
                    "w-full",
                  )}
                  params={{ makerId: String(maker.id) }}
                  to="/admin/makers/$makerId/edit"
                >
                  <FontAwesomeIcon aria-hidden="true" icon={faPencil} />
                  {t("web.action.edit")}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
            {t("web.admin.makers.empty")}
          </p>
        )}
      </main>
    </AdminPageShell>
  );
}

/**
 * Maps each schema issue to its form field path; the first issue for a field wins.
 *
 * @param issues - Issues from a failed maker profile parse.
 * @returns Error keys by field path, such as `links[0].url`.
 */
function fieldErrorKeys(
  issues: readonly z.core.$ZodIssue[],
): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const { message, path } of issues) {
    const name = path
      .map((part, i) =>
        typeof part === "number"
          ? `[${part}]`
          : `${i ? "." : ""}${String(part)}`,
      )
      .join("");
    fields[name] ??= message;
  }
  return fields;
}

/** Address fields of the maker form, in display order. */
const addressFields = ["street", "city", "region", "postalCode"] as const;
/** Maker form fields that can show their own error. */
type MakerFieldName =
  | "name"
  | "rootUrl"
  | "phone"
  | "description"
  | (typeof addressFields)[number]
  | "countryCode"
  | "links";
/** One link row as the form edits it; a blank name means none. */
type MakerLinkDraft = {
  /** Link kind. */
  kind: MakerLinkKind;
  /** Optional name. */
  label: string;
  /** Address. */
  url: string;
};
/** A link row control that takes focus after the list changes. */
type LinkFocus = {
  /** Row index, or -1 for the "Add link" button. */
  index: number;
  /** Which control. */
  control: "add" | "down" | "remove" | "up" | "url";
};
/** Maker schema/form feedback normalized by TanStack Form. */
type MakerValidation = {
  /** Existing global error key. */
  form?: string;
  /** Per-field error keys by field path, such as `links[0].url`. */
  fields?: Partial<Record<string, string>>;
};
/** Form fields holding a pending logo, with the theme each is for. */
const makerLogoFields = [
  { field: "logoLight", kind: "logo_light", theme: "light" },
  { field: "logoDark", kind: "logo_dark", theme: "dark" },
] as const;
/** Form field holding a pending logo. */
type MakerLogoField = (typeof makerLogoFields)[number]["field"];
/** Maker failure feedback and any captured files still needing upload. */
type MakerSaveOutcome = MakerValidation & {
  /** Failed captured uploads retained for retry. */
  failedImages?: File[];
  /** Logo fields whose files uploaded before the failure. */
  uploadedLogos?: MakerLogoField[];
};
/** Maker profile save and editor readiness. */
type MakerEditorState = {
  /** Whether Markdown initialization is pending. */
  loading: boolean;
  /** Captured profile save lifetime. */
  save: EffectEntity<MakerEditorState, MakerEditorEvent> | undefined;
};
/** Maker-specific editor and save intent. */
type MakerEditorEvent =
  | {
      /** Receives editor readiness. */
      type: "editorLoadingChanged";
      /** Current editor loading state. */
      loading: boolean;
    }
  | {
      /** Submits one validated maker profile. */
      type: "saveRequested";
      /** Existing profile wire values. */
      values: {
        /** City. */
        city: string;
        /** ISO country code, or empty. */
        countryCode: string;
        /** Existing profile description. */
        description: string;
        /** Link rows in display order. */
        links: MakerLinkDraft[];
        /** Existing maker identity. */
        makerId: number | null;
        /** Existing name. */
        name: string;
        /** Phone number as typed. */
        phone: string;
        /** Postal code. */
        postalCode: string;
        /** Province or state. */
        region: string;
        /** Existing root URL. */
        rootUrl: string;
        /** Street address. */
        street: string;
      };
      /** Pending image files captured at submission. */
      images: File[];
      /** Pending logo files captured at submission. */
      logos: Partial<Record<MakerLogoField, File>>;
    }
  | {
      /** Stops a completed profile save. */
      type: "saveFinished";
    };
/** One confirmed maker profile save. */
type MakerEditorEffect = Extract<
  MakerEditorEvent,
  {
    /** Captured intent discriminant. */
    type: "saveRequested";
  }
>;

/**
 * Renders the maker profile create or edit form.
 *
 * @param props - Maker form properties.
 * @param props.maker - Existing maker profile, or `undefined` for creation.
 * @returns The maker profile form page.
 */
export function AdminMakerFormPage({ maker }: AdminMakerFormPageProperties) {
  const { userId } = useAuth();
  return (
    <AdminMakerForm key={`${userId}:${maker?.id ?? "new"}`} maker={maker} />
  );
}

/**
 * Owns one account/maker profile draft and committed save.
 * @param props - Existing maker profile.
 * @returns Scoped maker authoring form.
 */
function AdminMakerForm({ maker }: AdminMakerFormPageProperties) {
  const { getToken } = useAuth();
  const { locale } = useLocale();
  const navigate = useNavigate();
  const form = useForm({
    defaultValues: {
      name: maker?.name ?? "",
      rootUrl: maker?.rootUrl ?? "",
      phone: maker?.phone?.display ?? "",
      description: maker?.description ?? "",
      street: maker?.location?.street ?? "",
      city: maker?.location?.city ?? "",
      region: maker?.location?.region ?? "",
      postalCode: maker?.location?.postalCode ?? "",
      countryCode: maker?.location?.countryCode ?? "",
      links: (maker?.links ?? []).map(
        ({ kind, label, url }): MakerLinkDraft => ({
          kind,
          label: label ?? "",
          url,
        }),
      ),
      images: [] as File[],
      existingImages: maker?.images ?? [],
      logoLight: [] as File[],
      logoDark: [] as File[],
    },
    validators: {
      /**
       * Validates the existing maker profile before any write starts.
       * @param input - Current maker fields.
       * @returns Existing localized form and field feedback.
       */
      onSubmit: ({ value }): MakerValidation | undefined => {
        const result = makerProfileSchema.safeParse({
          ...value,
          makerId: savedMakerId.current,
        });
        if (!result.success)
          return {
            form: "web.catalog.error.form",
            fields: fieldErrorKeys(result.error.issues),
          };
        return undefined;
      },
    },
    /**
     * Captures one validated profile save and selected uploads.
     * @param input - Current form values.
     */
    onSubmit: ({ value }) => {
      dispatch({
        type: "saveRequested",
        values: {
          name: value.name,
          rootUrl: value.rootUrl,
          phone: value.phone,
          description: value.description,
          street: value.street,
          city: value.city,
          region: value.region,
          postalCode: value.postalCode,
          countryCode: value.countryCode,
          links: value.links,
          makerId: savedMakerId.current,
        },
        images: value.images,
        logos: { logoDark: value.logoDark[0], logoLight: value.logoLight[0] },
      });
    },
  });
  const {
    name,
    rootUrl,
    phone,
    description,
    images,
    existingImages,
    links,
    logoDark,
    logoLight,
    ...address
  } = useStore(form.store, (state) => state.values);
  const fieldErrors = useStore(form.store, (state) => state.fieldMeta);
  const formError = useStore(form.store, (state) => state.errorMap.onSubmit);
  const savedMakerId = useRef(maker?.id ?? null);
  // Read by the next commit's ref callbacks, after a row is added, moved or removed.
  const linkFocus = useRef<LinkFocus | null>(null);
  const task = useRef<{
    /** Descriptor whose profile mutation must not replay. */
    effect: MakerEditorEffect;
    /** Server and upload result retained while suspended. */
    promise: Promise<MakerSaveOutcome | undefined>;
  } | null>(null);
  const [ui, dispatch] = useEffectReducer<
    MakerEditorState,
    MakerEditorEvent,
    MakerEditorEffect
  >(
    (state, event, exec) => {
      if (event.type === "editorLoadingChanged")
        return state.loading === event.loading
          ? state
          : { ...state, loading: event.loading };
      if (event.type === "saveRequested")
        return state.loading || state.save
          ? state
          : { ...state, save: exec(event) };
      exec.stop(state.save);
      return { ...state, save: undefined };
    },
    { loading: true, save: undefined },
    {
      /**
       * Saves metadata before images and retains a created identity after upload failure.
       * @param _state - Current editor/save controls.
       * @param effect - Validated maker metadata and captured uploads.
       * @param dispatch - Terminal dispatcher.
       * @param context - Current account observer lifetime.
       */
      saveRequested: (_state, effect, dispatch, { signal }) => {
        if (task.current?.effect !== effect)
          task.current = {
            effect,
            promise: (async (): Promise<MakerSaveOutcome | undefined> => {
              const uploadedLogos: MakerLogoField[] = [];
              try {
                const result = await saveAdminMaker({
                  data: {
                    ...effect.values,
                    locale,
                    makerId: savedMakerId.current,
                  },
                });
                if (!result.ok)
                  return {
                    form: result.formError,
                    fields: Object.fromEntries(
                      Object.entries(result.fieldErrors).map(
                        ([name, errors]) => [
                          name,
                          Array.isArray(errors) ? errors[0] : undefined,
                        ],
                      ),
                    ),
                  };
                savedMakerId.current = result.maker.id;
                if (result.pinned)
                  toast.success(
                    formatTranslation(
                      result.pinned.streetDropped
                        ? "web.admin.makers.pinnedFallback"
                        : "web.admin.makers.pinned",
                      { place: result.pinned.place },
                      locale,
                    ),
                  );
                for (const { field, kind } of makerLogoFields) {
                  const file = effect.logos[field];
                  if (!file) continue;
                  const bitmap = await createImageBitmap(file);
                  const { height, width } = bitmap;
                  bitmap.close();
                  await uploadImages({
                    files: [file],
                    getToken,
                    locale,
                    logo: { height, kind, width },
                    targetId: result.maker.id,
                    targetType: "maker",
                  });
                  uploadedLogos.push(field);
                }
                if (effect.images.length) {
                  const uploads = await uploadImages({
                    files: effect.images,
                    getToken,
                    locale,
                    targetId: result.maker.id,
                    targetType: "maker",
                  });
                  if (uploads.failed.length)
                    return {
                      form: "web.catalog.error.form",
                      failedImages: uploads.failed,
                      uploadedLogos,
                    };
                }
                return undefined;
              } catch (error) {
                return {
                  form:
                    (error as ImageUploadError | null)?.key ===
                    "web.admin.makers.logoDuplicate"
                      ? "web.admin.makers.logoDuplicate"
                      : "web.catalog.error.form",
                  uploadedLogos,
                };
              }
            })(),
          };
        void task.current.promise.then((error) => {
          if (signal.aborted) return;
          dispatch({ type: "saveFinished" });
          if (error) {
            const failed = error.failedImages;
            if (failed)
              form.setFieldValue("images", (current) => [
                ...current.filter((file) => !effect.images.includes(file)),
                ...failed,
              ]);
            for (const field of error.uploadedLogos ?? [])
              form.setFieldValue(field, (current) =>
                current[0] === effect.logos[field] ? [] : current,
              );
            form.setErrorMap({ onSubmit: error });
          } else void navigate({ to: "/admin/makers" });
        });
      },
    },
  );
  /**
   * Receives editor readiness through the stable legacy editor callback contract.
   * @param loading - Whether Markdown is initializing.
   */
  const receiveEditorLoading = useCallback(
    (loading: boolean) => dispatch({ type: "editorLoadingChanged", loading }),
    [dispatch],
  );
  const editorLoading = ui.loading;
  const busy = Boolean(ui.save);
  /**
   * Formats maker-form copy for the active locale.
   *
   * @param key - Localization key.
   * @param values - Translation interpolation values.
   * @returns Localized maker-form copy.
   */
  const t = (
    key: TranslationKey,
    values: Readonly<Record<string, unknown>> = {},
  ) => formatTranslation(key, values, locale);
  const title = maker
    ? t("web.admin.makers.editMaker", { name: maker.name })
    : t("web.action.addMaker");

  /**
   * Returns the first localized error for one maker field.
   *
   * @param field - Maker form field name.
   * @returns The localized error, or `undefined` when valid.
   */
  function errorFor(field: MakerFieldName) {
    const key = fieldErrors[field]?.errors[0];
    return key ? t(key as TranslationKey) : undefined;
  }

  /**
   * Returns the first localized error for one link row field.
   *
   * @param index - Row index.
   * @param field - `url` or `label`.
   * @returns The localized error, or `undefined` when valid.
   */
  function linkErrorFor(index: number, field: "label" | "url") {
    const key = fieldErrors[`links[${index}].${field}`]?.errors[0];
    const kind = links[index]?.kind ?? "website";
    return key
      ? t(key as TranslationKey, { kind: t(`web.makers.linkKind.${kind}`) })
      : undefined;
  }

  /**
   * Gives a link control focus when the last list change asked for it.
   *
   * @param index - Row index, or -1 for "Add link".
   * @param control - Which control.
   * @returns A ref callback.
   */
  function focusLink(index: number, control: LinkFocus["control"]) {
    return (node: HTMLElement | null) => {
      const target = linkFocus.current;
      if (!node || target?.index !== index || target.control !== control)
        return;
      linkFocus.current = null;
      node.focus();
    };
  }

  return (
    <AdminPageShell
      breadcrumbItems={[
        { label: t("web.admin.makers.title"), to: "/admin/makers" },
      ]}
      section="makers"
      title={title}
    >
      <main className="grid content-start gap-5 p-4 md:p-6">
        <h1 className="m-0 text-2xl font-semibold">{title}</h1>
        <form
          className="grid max-w-2xl gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (busy || editorLoading) return;
            form.setErrorMap({ onSubmit: { form: "", fields: {} } });
            void form.handleSubmit();
          }}
        >
          <MakerField
            error={errorFor("name")}
            label={t("web.catalog.field.name")}
          >
            <Input
              aria-invalid={Boolean(errorFor("name"))}
              disabled={busy}
              maxLength={200}
              onChange={(event) =>
                form.setFieldValue("name", event.target.value)
              }
              required
              value={name}
            />
          </MakerField>
          <MakerField label={t("web.catalog.field.slug")}>
            <Input readOnly value={maker?.slug ?? productSlugPreview(name)} />
          </MakerField>
          <MakerField
            error={errorFor("rootUrl")}
            label={t("web.admin.makers.rootUrl")}
          >
            <Input
              aria-invalid={Boolean(errorFor("rootUrl"))}
              disabled={busy}
              onChange={(event) =>
                form.setFieldValue("rootUrl", event.target.value)
              }
              type="url"
              value={rootUrl}
            />
          </MakerField>
          <MakerField
            error={errorFor("phone")}
            label={t("web.admin.makers.phone")}
          >
            <Input
              aria-invalid={Boolean(errorFor("phone"))}
              autoComplete="off"
              disabled={busy}
              onChange={(event) =>
                form.setFieldValue("phone", event.target.value)
              }
              type="tel"
              value={phone}
            />
          </MakerField>
          <form.Field mode="array" name="links">
            {(linksField) => (
              <fieldset className="grid gap-4 rounded-lg border border-border p-4">
                <legend className="px-1 text-sm font-semibold">
                  {t("web.admin.makers.links")}
                </legend>
                <p className="m-0 text-sm text-muted-foreground">
                  {t("web.admin.makers.linksHint")}
                </p>
                {links.length ? (
                  <ol className="m-0 grid list-none gap-3 p-0">
                    {links.map((link, index) => {
                      const number = index + 1;
                      const urlError = linkErrorFor(index, "url");
                      const labelError = linkErrorFor(index, "label");
                      return (
                        // Rows have no id; TanStack Form moves values and errors by index.
                        <li
                          className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[11rem_minmax(0,1fr)]"
                          key={index}
                        >
                          <MakerField label={t("web.admin.makers.linkKind")}>
                            <select
                              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                              disabled={busy}
                              onChange={(event) => {
                                form.setFieldValue(
                                  `links[${index}].kind`,
                                  event.target.value as MakerLinkKind,
                                );
                                // The URL's error named the old kind; the next save checks again.
                                form.setFieldMeta(
                                  `links[${index}].url`,
                                  (meta) => ({
                                    ...meta,
                                    errorMap: {
                                      ...meta.errorMap,
                                      onSubmit: undefined,
                                    },
                                  }),
                                );
                              }}
                              value={link.kind}
                            >
                              {makerLinkKinds.map((kind) => (
                                <option key={kind} value={kind}>
                                  {t(`web.makers.linkKind.${kind}`)}
                                </option>
                              ))}
                            </select>
                          </MakerField>
                          <form.Field name={`links[${index}].url`}>
                            {(field) => (
                              <MakerField
                                error={urlError}
                                label={t("web.admin.makers.linkUrl")}
                              >
                                <Input
                                  aria-invalid={Boolean(urlError)}
                                  autoComplete="off"
                                  disabled={busy}
                                  onChange={(event) =>
                                    field.handleChange(event.target.value)
                                  }
                                  onPaste={(event) => {
                                    const kind = detectMakerLinkKind(
                                      event.clipboardData
                                        .getData("text")
                                        .trim(),
                                    );
                                    if (kind)
                                      form.setFieldValue(
                                        `links[${index}].kind`,
                                        kind,
                                      );
                                  }}
                                  ref={focusLink(index, "url")}
                                  type="url"
                                  value={field.state.value}
                                />
                              </MakerField>
                            )}
                          </form.Field>
                          <form.Field name={`links[${index}].label`}>
                            {(field) => (
                              <MakerField
                                error={labelError}
                                label={t("web.admin.makers.linkName")}
                              >
                                <Input
                                  aria-invalid={Boolean(labelError)}
                                  autoComplete="off"
                                  disabled={busy}
                                  maxLength={maxMakerLinkLabelLength}
                                  onChange={(event) =>
                                    field.handleChange(event.target.value)
                                  }
                                  value={field.state.value}
                                />
                              </MakerField>
                            )}
                          </form.Field>
                          <div className="flex gap-2 sm:col-span-2 sm:justify-end">
                            <Button
                              aria-label={t("web.admin.makers.moveLinkUp", {
                                number,
                              })}
                              disabled={busy || index === 0}
                              onClick={() => {
                                // At the top the up button is disabled, so focus its neighbour.
                                linkFocus.current = {
                                  index: index - 1,
                                  control: index === 1 ? "down" : "up",
                                };
                                linksField.moveValue(index, index - 1);
                              }}
                              ref={focusLink(index, "up")}
                              size="icon"
                              type="button"
                              variant="outline"
                            >
                              <FontAwesomeIcon
                                aria-hidden="true"
                                icon={faArrowUp}
                              />
                            </Button>
                            <Button
                              aria-label={t("web.admin.makers.moveLinkDown", {
                                number,
                              })}
                              disabled={busy || index === links.length - 1}
                              onClick={() => {
                                linkFocus.current = {
                                  index: index + 1,
                                  control:
                                    index + 2 === links.length ? "up" : "down",
                                };
                                linksField.moveValue(index, index + 1);
                              }}
                              ref={focusLink(index, "down")}
                              size="icon"
                              type="button"
                              variant="outline"
                            >
                              <FontAwesomeIcon
                                aria-hidden="true"
                                icon={faArrowDown}
                              />
                            </Button>
                            <Button
                              aria-label={t("web.admin.makers.removeLink", {
                                number,
                              })}
                              disabled={busy}
                              onClick={() => {
                                linkFocus.current =
                                  links.length > 1
                                    ? {
                                        index: Math.min(
                                          index,
                                          links.length - 2,
                                        ),
                                        control: "remove",
                                      }
                                    : { index: -1, control: "add" };
                                linksField.removeValue(index);
                              }}
                              ref={focusLink(index, "remove")}
                              size="icon"
                              type="button"
                              variant="outline"
                            >
                              <FontAwesomeIcon
                                aria-hidden="true"
                                icon={faTrash}
                              />
                            </Button>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                ) : null}
                {errorFor("links") ? (
                  <p className="m-0 text-xs text-destructive" role="alert">
                    {errorFor("links")}
                  </p>
                ) : null}
                <Button
                  className="w-fit"
                  disabled={busy || links.length >= maxMakerLinks}
                  onClick={() => {
                    linkFocus.current = { index: links.length, control: "url" };
                    linksField.pushValue({
                      kind: "website",
                      label: "",
                      url: "",
                    });
                  }}
                  ref={focusLink(-1, "add")}
                  type="button"
                  variant="outline"
                >
                  {t("web.admin.makers.addLink")}
                </Button>
              </fieldset>
            )}
          </form.Field>
          <fieldset className="grid gap-4 rounded-lg border border-border p-4">
            <legend className="px-1 text-sm font-semibold">
              {t("web.admin.makers.location")}
            </legend>
            <p className="m-0 text-sm text-muted-foreground">
              {t("web.admin.makers.locationHint")}
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              {addressFields.map((field) => (
                <div
                  className={field === "street" ? "sm:col-span-2" : undefined}
                  key={field}
                >
                  <MakerField
                    error={errorFor(field)}
                    label={t(`web.admin.makers.${field}`)}
                  >
                    <Input
                      aria-invalid={Boolean(errorFor(field))}
                      autoComplete="off"
                      disabled={busy}
                      maxLength={200}
                      onChange={(event) =>
                        form.setFieldValue(field, event.target.value)
                      }
                      value={address[field]}
                    />
                  </MakerField>
                </div>
              ))}
              {/* A mounted field receives location errors before anyone picks a country. */}
              <form.Field name="countryCode">
                {(field) => (
                  <MakerField
                    error={errorFor("countryCode")}
                    label={t("web.admin.makers.country")}
                  >
                    <CountryCombobox
                      disabled={busy}
                      locale={locale}
                      onChange={field.handleChange}
                      t={t}
                      value={field.state.value}
                    />
                  </MakerField>
                )}
              </form.Field>
            </div>
            {maker?.location ? (
              <p className="m-0 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                <span>
                  {t("web.admin.makers.pin", {
                    latitude: maker.location.latitude,
                    longitude: maker.location.longitude,
                  })}
                </span>
                <span aria-hidden="true">·</span>
                <a
                  className="underline underline-offset-2"
                  href={`https://www.openstreetmap.org/?mlat=${maker.location.latitude}&mlon=${maker.location.longitude}#map=15/${maker.location.latitude}/${maker.location.longitude}`}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  {t("web.admin.makers.openInOsm")}
                </a>
                <span aria-hidden="true">·</span>
                <span>{t("web.admin.makers.osmCredit")}</span>
              </p>
            ) : null}
          </fieldset>
          <CatalogMarkdownEditor
            defaultValue={description}
            disabled={busy}
            error={errorFor("description")}
            help={t("web.catalog.help.markdownDescription")}
            id="maker-description"
            label={t("web.catalog.field.description")}
            onChange={(value) => form.setFieldValue("description", value)}
            onLoadingChange={receiveEditorLoading}
          />
          <fieldset className="grid gap-3">
            <legend className="mb-1 text-sm font-medium">
              {t("web.admin.makers.logo")}
            </legend>
            <div className="grid gap-4 md:grid-cols-2">
              {makerLogoFields.map(({ field, theme }) => {
                // What a visitor sees in this theme: one logo shows in both.
                const saved =
                  maker?.logo[theme] ??
                  maker?.logo[theme === "light" ? "dark" : "light"];
                return (
                  <div className="grid content-start gap-2" key={field}>
                    <FileDropInput
                      accept=".avif,.jpeg,.jpg,.png,.webp"
                      browseLabel={t("web.resources.upload.browseFiles")}
                      description={t("web.admin.makers.logoHint")}
                      fileTypes={t("web.resources.upload.imageTypes")}
                      files={field === "logoLight" ? logoLight : logoDark}
                      id={`maker-logo-${theme}`}
                      label={t(
                        field === "logoLight"
                          ? "web.admin.makers.logoLight"
                          : "web.admin.makers.logoDark",
                      )}
                      onFilesChange={(files) =>
                        form.setFieldValue(field, files)
                      }
                      onRemove={() => form.setFieldValue(field, [])}
                      removeFileLabel={t("web.action.close")}
                    />
                    {saved ? (
                      <div
                        className={`${theme} grid h-24 place-items-center rounded-lg border border-border bg-card p-3`}
                      >
                        <img
                          alt={t("web.makers.logoAlt", { name: maker?.name })}
                          className="h-16 w-auto max-w-60 object-contain"
                          height={saved.height}
                          src={saved.url}
                          width={saved.width}
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </fieldset>
          <MakerImageFields
            existingImages={existingImages}
            images={images}
            locale={locale}
            onExistingImageChanged={(image) =>
              form.setFieldValue("existingImages", (current) =>
                current.map((candidate) =>
                  candidate.id === image.id ? image : candidate,
                ),
              )
            }
            onImagesChange={(value) => form.setFieldValue("images", value)}
            t={t}
          />
          {formError ? (
            <p className="m-0 text-sm text-destructive" role="alert">
              {t(
                (typeof formError === "string"
                  ? formError
                  : formError.form) as TranslationKey,
              )}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || editorLoading} type="submit">
              {t("action.save")}
            </Button>
            <Link
              className={buttonVariants({ variant: "outline" })}
              to="/admin/makers"
            >
              {t("action.cancel")}
            </Link>
          </div>
        </form>
      </main>
    </AdminPageShell>
  );
}

/**
 * Renders a searchable country picker with localized country names.
 *
 * @param props - Country picker properties.
 * @param props.disabled - Whether the picker is disabled.
 * @param props.locale - Locale for country names and sorting.
 * @param props.onChange - Receives the chosen ISO code, or an empty string when cleared.
 * @param props.t - Maker-form translator.
 * @param props.value - Selected ISO code, or an empty string.
 * @returns The country picker.
 */
function CountryCombobox({
  disabled,
  locale,
  onChange,
  t,
  value,
}: {
  /** Whether the picker is disabled. */
  disabled: boolean;
  /** Locale for country names and sorting. */
  locale: SupportedLocale;
  /**
   * Receives the chosen country.
   *
   * @param code - ISO code, or an empty string when cleared.
   */
  onChange: (code: string) => void;
  /**
   * Translates a maker-form key.
   *
   * @param key - Translation key.
   * @returns Localized text.
   */
  t: (key: TranslationKey) => string;
  /** Selected ISO code, or an empty string. */
  value: string;
}) {
  const countries = useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: "region" });
    return countryCodes
      .map((code) => ({ id: code, name: names.of(code) ?? code }))
      .sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [locale]);
  return (
    <CatalogCombobox
      ariaLabel={t("web.admin.makers.country")}
      disabled={disabled}
      items={countries}
      onValueChange={(country) => onChange(country ? String(country.id) : "")}
      placeholder={t("web.admin.makers.countryPlaceholder")}
      removeLabel={t("web.action.close")}
      showSelectedPill
      value={countries.find(({ id }) => id === value) ?? null}
    />
  );
}

/** Independent maker image mutation lifetimes. */
type MakerImageState = ReadonlyMap<
  number,
  EffectEntity<MakerImageState, MakerImageEvent>
>;
/** Maker image action and terminal cleanup. */
type MakerImageEvent =
  | {
      /** Requests one archive/restore action. */
      type: "requested";
      /** Selected persisted image. */
      image: CatalogImage;
    }
  | {
      /** Stops one completed image action. */
      type: "finished";
      /** Completed persisted image. */
      imageId: number;
    };
/** Captured persisted image whose archive state is changing. */
type MakerImageEffect = Extract<
  MakerImageEvent,
  {
    /** Captured intent discriminant. */
    type: "requested";
  }
>;

/**
 * Renders maker image upload, placeholder, archive, and restore controls.
 *
 * @param props - Maker image field properties.
 * @returns Maker image administration controls.
 */
function MakerImageFields({
  existingImages,
  images,
  locale,
  onExistingImageChanged,
  onImagesChange,
  t,
}: {
  /** Persisted active and archived maker images. */
  existingImages: CatalogImage[];
  /** Images waiting to upload after the maker is saved. */
  images: File[];
  /** Active interface locale. */
  locale: SupportedLocale;
  /**
   * Receives persisted image state changes.
   *
   * @param image - Updated persisted image.
   */
  onExistingImageChanged(image: CatalogImage): void;
  /**
   * Receives pending upload changes.
   *
   * @param images - Updated pending images.
   */
  onImagesChange(images: File[]): void;
  /**
   * Formats localized maker image copy.
   *
   * @param key - Localization key.
   * @param values - Translation interpolation values.
   * @returns Localized copy.
   */
  t(key: TranslationKey, values?: Readonly<Record<string, unknown>>): string;
}) {
  const tasks = useRef(
    new Map<
      number,
      {
        /** Descriptor whose image mutation must not replay. */
        effect: MakerImageEffect;
        /** Retained mutation completion. */
        promise: Promise<boolean>;
      }
    >(),
  );
  const [pending, dispatchImage] = useEffectReducer<
    MakerImageState,
    MakerImageEvent,
    MakerImageEffect
  >(
    (state, event, exec) => {
      const next = new Map(state);
      if (event.type === "requested") {
        if (next.has(event.image.id)) return state;
        next.set(event.image.id, exec(event));
      } else {
        exec.stop(next.get(event.imageId));
        next.delete(event.imageId);
      }
      return next;
    },
    new Map(),
    {
      /**
       * Observes one maker image action through its mounted account/maker form.
       * @param _state - Current pending image actions.
       * @param effect - Captured image and its previous archive state.
       * @param dispatch - Terminal dispatcher.
       * @param context - Current observer lifetime.
       */
      requested: (_state, effect, dispatch, { signal }) => {
        if (tasks.current.get(effect.image.id)?.effect !== effect)
          tasks.current.set(effect.image.id, {
            effect,
            promise: Promise.resolve()
              .then(() =>
                effect.image.deletedAt
                  ? restoreCatalogImage({
                      data: { imageId: effect.image.id, targetType: "maker" },
                    })
                  : softDeleteCatalogImage({
                      data: { imageId: effect.image.id, targetType: "maker" },
                    }),
              )
              .then(
                () => true,
                () => false,
              ),
          });
        void tasks.current.get(effect.image.id)?.promise.then((success) => {
          if (signal.aborted) return;
          tasks.current.delete(effect.image.id);
          dispatch({ type: "finished", imageId: effect.image.id });
          if (!success) {
            toast.error(t("web.catalog.error.form"));
            return;
          }
          onExistingImageChanged({
            ...effect.image,
            deletedAt: effect.image.deletedAt ? null : new Date(),
            deletedByClerkId: null,
            deletedByRole: effect.image.deletedAt ? null : "admin",
          });
        });
      },
    },
  );
  const guidance = getImageUploadGuidance(locale);
  const activeImages = existingImages.filter(({ deletedAt }) => !deletedAt);
  return (
    <section className="grid gap-3">
      <FileDropInput
        accept=".avif,.jpeg,.jpg,.png,.webp"
        aspectRatio={4 / 3}
        aspectRatioHelpHref="/help/image-size-and-resolution-guide"
        aspectRatioHelpLabel={guidance.helpLabel}
        aspectRatioWarning={guidance.warning}
        browseLabel={t("web.resources.upload.browseFiles")}
        description={t("web.resources.upload.imagesHelp", {
          maxFileSize: formatMiB(maxImageBytes, locale),
          maxImages: maxImageSessionFiles,
          maxSessionSize: formatMiB(maxImageSessionBytes, locale),
        })}
        fileTypes={t("web.resources.upload.imageTypes")}
        files={images}
        id="maker-images"
        label={t("web.resources.upload.imagesLabel")}
        multiple
        onFilesChange={(additions) => onImagesChange([...images, ...additions])}
        onRemove={(index) =>
          onImagesChange(
            images.filter((_image, candidate) => candidate !== index),
          )
        }
        removeFileLabel={t("web.action.close")}
      />
      {!activeImages.length && !images.length ? (
        <div className="grid aspect-[4/3] max-w-sm place-items-center rounded-lg border border-dashed border-border bg-muted text-muted-foreground">
          <div className="grid justify-items-center gap-2 text-sm">
            <FontAwesomeIcon
              aria-hidden="true"
              className="size-8"
              icon={faIndustry}
            />
            <span>{t("web.admin.makers.imagesEmpty")}</span>
          </div>
        </div>
      ) : null}
      {existingImages.map((image) => (
        <div
          className="flex min-w-0 items-center gap-3 rounded-lg border border-border p-3"
          key={image.id}
        >
          <img
            alt={t("web.resources.detail.imageAlt", { name: image.fileName })}
            className="size-16 shrink-0 rounded-md object-cover"
            src={image.url}
          />
          <span className="min-w-0 flex-1 truncate text-sm">
            {image.fileName}
          </span>
          <Button
            aria-label={t("web.admin.makers.imageAction", {
              action: t(
                image.deletedAt
                  ? "web.resources.action.restore"
                  : "web.resources.action.delete",
              ),
              fileName: image.fileName,
            })}
            disabled={pending.has(image.id)}
            onClick={() => dispatchImage({ type: "requested", image })}
            size="sm"
            type="button"
            variant="outline"
          >
            <FontAwesomeIcon
              aria-hidden="true"
              icon={image.deletedAt ? faArrowRotateLeft : faTrash}
            />
            {t(
              image.deletedAt
                ? "web.resources.action.restore"
                : "web.resources.action.delete",
            )}
          </Button>
        </div>
      ))}
    </section>
  );
}

/**
 * Renders one labelled maker-form control and its validation message.
 *
 * @param props - Field label, control, and optional localized error.
 * @returns The labelled maker-form field.
 */
function MakerField({
  children,
  error,
  label,
}: {
  /** Form control. */
  children: ReactNode;
  /** Localized validation error. */
  error?: string;
  /** Localized field label. */
  label: string;
}) {
  return (
    <label className="grid gap-2 text-sm font-medium">
      <span>{label}</span>
      {children}
      {error ? (
        <span className="text-xs text-destructive" role="alert">
          {error}
        </span>
      ) : null}
    </label>
  );
}
