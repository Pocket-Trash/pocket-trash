import {
  faMagnifyingGlass,
  faMessagePlus,
  faUser,
  faXmark,
} from "@awesome.me/kit-64c2f1f813/icons/classic/light";
import { useAuth } from "@clerk/tanstack-react-start";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  formatTranslation,
  type TranslationKey,
} from "@pocket-trash/localizations";
import { useForm, useStore } from "@tanstack/react-form";
import { useCallback, useRef } from "react";
import {
  type EffectEntity,
  type EffectFunction,
  useEffectReducer,
} from "use-effect-reducer";
import { AdminPageShell } from "@/components/admin-page-shell";
import { MarkdownEditor } from "@/components/markdown-editor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  maxNotificationRecipients,
  sendStaffNotification,
} from "@/lib/admin-notifications";
import { type AdminUserIdentity, searchAdminUsers } from "@/lib/user-bans";
import { useLocale } from "@/providers/locale-provider";

/** Longest title the database accepts. */
const titleMaxLength = 200;
/** Longest message the database accepts. */
const messageMaxLength = 5000;

/** Title and message captured when the staff member sends. */
type NotificationText = {
  /** Plain-text title. */
  title: string;
  /** Markdown message. */
  message: string;
};

/** Send-page state outside the text fields. */
export type SendNotificationState = {
  /** Who gets the notification. */
  audience: "everyone" | "users";
  /** Latest search results. */
  results: AdminUserIdentity[];
  /** Whether the latest search has finished. */
  searched: boolean;
  /** Chosen recipients. */
  recipients: AdminUserIdentity[];
  /** Text waiting for the send-to-everyone confirmation. */
  confirming: NotificationText | null;
  /** Send ID for the current message; kept for an unchanged retry so it adds nothing. */
  sendId: string;
  /** Audience and text of the last send that did not succeed, to spot a changed retry. */
  attempt: string | null;
  /** Draft number; a new draft remounts the message editor empty. */
  draft: number;
  /** Feedback from the last send. */
  status: {
    /** Whether the feedback reports a failure. */
    error: boolean;
    /** Localized feedback. */
    text: string;
  } | null;
  /** Monotonic operation lifetime. */
  revision: number;
  /** Kind of the running operation. */
  pending: "search" | "send" | null;
  /** Current search or send. */
  request:
    | EffectEntity<SendNotificationState, SendNotificationEvent>
    | undefined;
};

/** Send-page intents. */
export type SendNotificationEvent =
  | {
      /** Switches the audience. */
      type: "audienceChanged";
      /** New audience. */
      audience: "everyone" | "users";
    }
  | {
      /** Searches users. */
      type: "searchRequested";
      /** Submitted query. */
      query: string;
    }
  | {
      /** Adds a search result to the recipients. */
      type: "recipientAdded";
      /** Chosen user. */
      user: AdminUserIdentity;
    }
  | {
      /** Removes a recipient. */
      type: "recipientRemoved";
      /** Clerk ID of the removed user. */
      clerkId: string;
    }
  | ({
      /** Sends valid text; everyone sends wait for confirmation first. */
      type: "sendRequested";
    } & NotificationText)
  | {
      /** Sends the text waiting for confirmation. */
      type: "everyoneConfirmed";
    }
  | {
      /** Drops the text waiting for confirmation. */
      type: "everyoneCanceled";
    }
  | {
      /** Applies the current operation's result. */
      type: "finished";
      /** Operation lifetime that completed. */
      revision: number;
      /** Search results, or send feedback. */
      outcome: SendNotificationOutcome;
    };

/** A captured search or send. */
type SendNotificationEffect = {
  /** Operation lifetime. */
  revision: number;
} & (
  | {
      /** User search. */
      type: "search";
      /** Submitted query. */
      query: string;
    }
  | ({
      /** Staff send. */
      type: "send";
      /** Audience captured at send. */
      audience: "everyone" | "users";
      /** Recipient Clerk IDs captured at send. */
      clerkIds: string[];
      /** Send ID captured at send. */
      sendId: string;
    } & NotificationText)
);

/** Result of one operation. */
type SendNotificationOutcome =
  | {
      /** Search results. */
      results: AdminUserIdentity[];
    }
  | {
      /** Accounts that have the send. */
      recipientCount: number;
    }
  | {
      /** Localized failure. */
      error: string;
    };

/**
 * Builds the page state for a new message.
 *
 * @param sendId - Send ID for the new message.
 * @returns Empty send-page state.
 */
export function initialSendNotificationState(
  sendId: string,
): SendNotificationState {
  return {
    attempt: null,
    audience: "users",
    confirming: null,
    draft: 0,
    recipients: [],
    pending: null,
    request: undefined,
    results: [],
    revision: 0,
    searched: false,
    sendId,
    status: null,
  };
}

/**
 * Renders the administrator notification send page for the signed-in account.
 *
 * @returns Account-scoped send page.
 */
export function AdminSendNotificationPage() {
  const { userId } = useAuth();
  return (
    <AdminSendNotificationContent
      key={userId}
      sendId={() => crypto.randomUUID()}
    />
  );
}

/**
 * Owns one staff member's recipient search, text, confirmation, and send.
 *
 * @param props - Page inputs.
 * @param props.sendId - Creates a send ID for each new message.
 * @param props.initialState - Starting state, for stories.
 * @returns The send form.
 */
export function AdminSendNotificationContent({
  initialState,
  sendId,
}: {
  /** Starting state, for stories. */
  initialState?: SendNotificationState;
  /**
   * Creates a send ID for each new message.
   *
   * @returns A UUID.
   */
  sendId(): string;
}) {
  const { locale } = useLocale();
  /**
   * Formats copy for the active locale.
   *
   * @param key - Localization key.
   * @param values - Placeholder values.
   * @returns Localized copy.
   */
  const t = (key: TranslationKey, values: Record<string, unknown> = {}) =>
    formatTranslation(key, values, locale);
  const searchForm = useForm({
    defaultValues: { query: "" },
    /**
     * Searches the submitted query.
     *
     * @param input - Current search field.
     */
    onSubmit: ({ value }) => {
      if (value.query.trim())
        dispatch({ type: "searchRequested", query: value.query.trim() });
    },
  });
  const query = useStore(searchForm.store, (state) => state.values.query);
  const form = useForm({
    defaultValues: { message: "", title: "" },
    validators: {
      /**
       * Requires a title and a message.
       *
       * @param input - Current text fields.
       * @returns Field errors, when any.
       */
      onSubmit: ({ value }) => {
        const fields = {
          ...(value.title.trim()
            ? {}
            : { title: t("web.admin.notifications.send.titleRequired") }),
          ...(!value.message.trim()
            ? { message: t("web.admin.notifications.send.messageRequired") }
            : value.message.trim().length > messageMaxLength
              ? // shortcut: reuses a translated feedback string, until a send-page key ships (ENG-770).
                { message: t("web.feedback.new.descriptionHelp") }
              : {}),
        };
        return Object.keys(fields).length ? { fields } : undefined;
      },
    },
    /**
     * Sends the validated text.
     *
     * @param input - Current text fields.
     */
    onSubmit: ({ value }) => {
      dispatch({
        message: value.message.trim(),
        title: value.title.trim(),
        type: "sendRequested",
      });
    },
  });
  const title = useStore(form.store, (state) => state.values.title);
  const errors = useStore(form.store, (state) => ({
    message: state.fieldMeta.message?.errors[0] as string | undefined,
    title: state.fieldMeta.title?.errors[0] as string | undefined,
  }));
  // Stable, so React attaches it once and focuses Cancel only when the confirmation opens.
  const focusOnMount = useCallback(
    (node: HTMLButtonElement | null) => node?.focus(),
    [],
  );
  // Returns focus to Send after the everyone confirmation closes.
  const refocusSubmit = useRef(false);
  const task = useRef<{
    /** Send whose server call must not replay. */
    effect: SendNotificationEffect;
    /** Retained server result. */
    promise: Promise<SendNotificationOutcome>;
  } | null>(null);
  /**
   * Runs a captured search or send, and reports only to the current lifetime.
   *
   * @param _state - Current state.
   * @param effect - Captured operation.
   * @param dispatch - Result dispatcher.
   * @param context - Current observer lifetime.
   */
  const execute: EffectFunction<
    SendNotificationState,
    SendNotificationEvent,
    SendNotificationEffect
  > = (_state, effect, dispatch, { signal }) => {
    if (effect.type !== "send" || task.current?.effect !== effect)
      task.current = {
        effect,
        promise: (async (): Promise<SendNotificationOutcome> => {
          try {
            if (effect.type === "search")
              return {
                results: await searchAdminUsers({
                  data: { query: effect.query },
                  signal,
                }),
              };
            return {
              recipientCount: await sendStaffNotification({
                data: {
                  audience:
                    effect.audience === "everyone"
                      ? { type: "everyone" }
                      : { clerkIds: effect.clerkIds, type: "users" },
                  message: effect.message,
                  sendId: effect.sendId,
                  title: effect.title,
                },
              }),
            };
          } catch (error) {
            return {
              error:
                error instanceof Error
                  ? error.message
                  : t("web.admin.notifications.send.failure"),
            };
          }
        })(),
      };
    void task.current.promise.then((outcome) => {
      if (signal.aborted) return;
      dispatch({ type: "finished", outcome, revision: effect.revision });
      if ("recipientCount" in outcome) form.reset();
    });
  };
  const [state, dispatch] = useEffectReducer<
    SendNotificationState,
    SendNotificationEvent,
    SendNotificationEffect
  >(
    (state, event, exec) => {
      const revision = state.revision + 1;
      /**
       * Starts a send of the given text to the current audience.
       *
       * @param text - Validated text.
       * @returns State with the send running.
       */
      const send = (text: NotificationText): SendNotificationState => {
        const clerkIds =
          state.audience === "users"
            ? state.recipients.map((user) => user.clerkId)
            : [];
        const attempt = JSON.stringify([state.audience, clerkIds, text]);
        // A retry keeps its send ID; a changed message after a failure is a new send.
        const id =
          state.attempt === null || state.attempt === attempt
            ? state.sendId
            : sendId();
        return {
          ...state,
          attempt,
          confirming: null,
          pending: "send",
          request: exec({
            ...text,
            audience: state.audience,
            clerkIds,
            revision,
            sendId: id,
            type: "send",
          }),
          revision,
          sendId: id,
          status: null,
        };
      };
      switch (event.type) {
        case "audienceChanged":
          return state.pending === "send"
            ? state
            : { ...state, audience: event.audience, confirming: null };
        case "searchRequested":
          return state.pending === "send"
            ? state
            : {
                ...state,
                pending: "search",
                request: exec.replace(state.request, {
                  query: event.query,
                  revision,
                  type: "search",
                }),
                revision,
                searched: false,
              };
        case "recipientAdded":
          return state.recipients.some(
            (user) => user.clerkId === event.user.clerkId,
          ) || state.recipients.length >= maxNotificationRecipients
            ? state
            : { ...state, recipients: [...state.recipients, event.user] };
        case "recipientRemoved":
          return {
            ...state,
            recipients: state.recipients.filter(
              (user) => user.clerkId !== event.clerkId,
            ),
          };
        case "sendRequested":
          if (state.pending === "send") return state;
          if (state.audience === "everyone")
            return {
              ...state,
              confirming: { message: event.message, title: event.title },
              status: null,
            };
          if (!state.recipients.length)
            return {
              ...state,
              status: {
                error: true,
                text: t("web.admin.notifications.send.recipientRequired"),
              },
            };
          return send(event);
        case "everyoneConfirmed":
          return state.confirming && state.pending !== "send"
            ? send(state.confirming)
            : state;
        case "everyoneCanceled":
          return { ...state, confirming: null };
        case "finished": {
          if (event.revision !== state.revision || !state.request) return state;
          exec.stop(state.request);
          const { outcome } = event;
          if ("results" in outcome)
            return {
              ...state,
              pending: null,
              request: undefined,
              results: outcome.results,
              searched: true,
            };
          if ("error" in outcome)
            return {
              ...state,
              pending: null,
              request: undefined,
              searched: state.pending === "search" || state.searched,
              status: { error: true, text: outcome.error },
            };
          return {
            ...initialSendNotificationState(sendId()),
            audience: state.audience,
            draft: state.draft + 1,
            revision: state.revision,
            status: {
              error: false,
              text: t("web.admin.notifications.send.success", {
                count: outcome.recipientCount,
              }),
            },
          };
        }
      }
    },
    initialState ?? initialSendNotificationState(sendId()),
    { search: execute, send: execute },
  );
  const sending = state.pending === "send";
  const searching = state.pending === "search";
  // Text and audience stay fixed while the everyone confirmation is open.
  const locked = sending || Boolean(state.confirming);
  const chosen = new Set(state.recipients.map((user) => user.clerkId));

  return (
    <AdminPageShell
      section="notifications"
      title={t("web.admin.notifications.send.title")}
    >
      <main className="grid w-full max-w-3xl gap-6 p-4 md:p-6">
        <p className="m-0 text-sm text-muted-foreground">
          {t("web.admin.notifications.send.description")}
        </p>

        <fieldset className="grid gap-3">
          <legend className="mb-2 text-sm font-semibold">
            {t("web.admin.notifications.send.audienceLabel")}
          </legend>
          <ToggleGroup
            aria-label={t("web.admin.notifications.send.audienceLabel")}
            onValueChange={(value) => {
              if (value)
                dispatch({
                  audience: value as "everyone" | "users",
                  type: "audienceChanged",
                });
            }}
            type="single"
            value={state.audience}
          >
            <ToggleGroupItem disabled={locked} value="users">
              {t("web.admin.notifications.send.audienceUsers")}
            </ToggleGroupItem>
            <ToggleGroupItem disabled={locked} value="everyone">
              {t("web.admin.notifications.send.audienceEveryone")}
            </ToggleGroupItem>
          </ToggleGroup>

          {state.audience === "everyone" ? (
            <p className="m-0 text-sm text-muted-foreground">
              {t("web.admin.notifications.send.audienceEveryoneHelp")}
            </p>
          ) : (
            <div className="grid gap-3">
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void searchForm.handleSubmit();
                }}
              >
                <label className="sr-only" htmlFor="notification-recipient">
                  {t("web.admin.notifications.send.recipientSearchLabel")}
                </label>
                <Input
                  id="notification-recipient"
                  onChange={(event) =>
                    searchForm.setFieldValue("query", event.target.value)
                  }
                  placeholder={t(
                    "web.admin.notifications.send.recipientSearchPlaceholder",
                  )}
                  value={query}
                />
                <Button
                  disabled={locked || searching}
                  type="submit"
                  variant="outline"
                >
                  <FontAwesomeIcon
                    aria-hidden="true"
                    icon={faMagnifyingGlass}
                  />
                  {t("web.action.search")}
                </Button>
              </form>
              {state.searched && !state.results.length ? (
                <p className="m-0 text-sm text-muted-foreground">
                  {t("web.admin.notifications.send.recipientNoResults")}
                </p>
              ) : null}
              <ul className="m-0 grid list-none gap-2 p-0">
                {state.results
                  .filter((user) => !chosen.has(user.clerkId))
                  .map((user) => (
                    <li key={user.clerkId}>
                      <Button
                        className="h-auto min-h-11 w-full justify-start px-3 py-2"
                        disabled={locked}
                        onClick={() =>
                          dispatch({ type: "recipientAdded", user })
                        }
                        type="button"
                        variant="outline"
                      >
                        <FontAwesomeIcon aria-hidden="true" icon={faUser} />
                        <span className="min-w-0 text-left">
                          <span className="block truncate">{user.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {user.email ?? user.username ?? user.clerkId}
                          </span>
                        </span>
                      </Button>
                    </li>
                  ))}
              </ul>
              <p className="m-0 text-sm font-medium">
                {t("web.admin.notifications.send.recipientsSelected", {
                  count: state.recipients.length,
                })}
              </p>
              <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                {state.recipients.map((user) => (
                  <li key={user.clerkId}>
                    <Button
                      aria-label={t(
                        "web.admin.notifications.send.removeRecipient",
                        { name: user.name },
                      )}
                      disabled={locked}
                      onClick={() =>
                        dispatch({
                          clerkId: user.clerkId,
                          type: "recipientRemoved",
                        })
                      }
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      {user.name}
                      <FontAwesomeIcon aria-hidden="true" icon={faXmark} />
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </fieldset>

        <form
          className="grid gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            form.setErrorMap({ onSubmit: { fields: {}, form: "" } });
            void form.handleSubmit();
          }}
        >
          <div className="grid gap-2">
            <label
              className="text-sm font-semibold"
              htmlFor="notification-title"
            >
              {t("web.admin.notifications.send.titleLabel")}
            </label>
            <Input
              aria-describedby={
                errors.title ? "notification-title-error" : undefined
              }
              aria-invalid={Boolean(errors.title)}
              disabled={locked}
              id="notification-title"
              maxLength={titleMaxLength}
              onChange={(event) =>
                form.setFieldValue("title", event.target.value)
              }
              value={title}
            />
            {errors.title ? (
              <p
                className="m-0 text-sm text-destructive"
                id="notification-title-error"
              >
                {errors.title}
              </p>
            ) : null}
          </div>
          <MarkdownEditor
            counter={{ limit: messageMaxLength, type: "characters" }}
            disabled={locked}
            error={errors.message ?? null}
            id="notification-message"
            key={state.draft}
            label={t("web.admin.notifications.send.messageLabel")}
            onChange={(value) => form.setFieldValue("message", value)}
          />
          <p className="m-0 text-sm text-muted-foreground">
            {t("web.admin.notifications.send.noRecall")}
          </p>

          {state.confirming ? (
            <section
              aria-labelledby="confirm-everyone-title"
              className="grid gap-3 rounded-lg border border-destructive p-4"
              role="alertdialog"
            >
              <h2
                className="m-0 text-base font-semibold"
                id="confirm-everyone-title"
              >
                {t("web.admin.notifications.send.confirmEveryone.title")}
              </h2>
              <p className="m-0 text-sm">
                {t("web.admin.notifications.send.confirmEveryone.description")}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => dispatch({ type: "everyoneConfirmed" })}
                  type="button"
                  variant="destructive"
                >
                  {t("web.admin.notifications.send.confirmEveryone.confirm")}
                </Button>
                <Button
                  onClick={() => {
                    refocusSubmit.current = true;
                    dispatch({ type: "everyoneCanceled" });
                  }}
                  ref={focusOnMount}
                  type="button"
                  variant="outline"
                >
                  {t("action.cancel")}
                </Button>
              </div>
            </section>
          ) : (
            <div>
              <Button
                disabled={sending}
                ref={(node: HTMLButtonElement | null) => {
                  if (node && refocusSubmit.current) node.focus();
                  refocusSubmit.current = false;
                }}
                type="submit"
              >
                <FontAwesomeIcon aria-hidden="true" icon={faMessagePlus} />
                {sending
                  ? t("web.admin.notifications.send.sending")
                  : t("web.admin.notifications.send.submit")}
              </Button>
            </div>
          )}
          <p
            aria-live="polite"
            className={
              state.status?.error
                ? "m-0 text-sm text-destructive"
                : "m-0 text-sm"
            }
            role="status"
          >
            {state.status?.text}
          </p>
        </form>
      </main>
    </AdminPageShell>
  );
}
