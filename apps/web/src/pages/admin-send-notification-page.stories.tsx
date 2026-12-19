import { formatTranslation } from "@pocket-trash/localizations";
import type { Meta, StoryObj } from "@storybook/tanstack-react";
import { expect, mocked, waitFor } from "storybook/test";
import {
  type StaffNotificationRequest,
  sendStaffNotification,
} from "@/lib/admin-notifications";
import { type AdminUserIdentity, searchAdminUsers } from "@/lib/user-bans";
import { mockStoryRole, StoryProviders } from "../../.storybook/story-fixtures";
import { AdminSendNotificationContent } from "./admin-send-notification-page";

/** Search result fixture. */
const user: AdminUserIdentity = {
  banned: false,
  clerkId: "target_user",
  email: "target@example.test",
  name: "Target user",
  username: "target",
};
/** Fixed send ID, so stories can assert the retry key. */
const sendId = "11111111-1111-4111-8111-111111111111";

/**
 * Formats en-US send-page copy.
 *
 * @param key - Send-page key under `web.admin.notifications.send`.
 * @param values - Placeholder values.
 * @returns Localized copy.
 */
const copy = (key: string, values: Record<string, unknown> = {}) =>
  formatTranslation(
    `web.admin.notifications.send.${key}` as Parameters<
      typeof formatTranslation
    >[0],
    values,
    "en-US",
  );

/** Administrator notification send page with mocked server functions. */
const meta = {
  args: {
    /**
     * Returns the fixed story send ID.
     *
     * @returns The story send ID.
     */
    sendId: () => sendId,
  },
  component: AdminSendNotificationContent,
  /** Signs in an admin and resolves search and send. */
  beforeEach: () => {
    mockStoryRole("admin");
    mocked(searchAdminUsers).mockResolvedValue([user]);
    mocked(sendStaffNotification).mockResolvedValue(1);
  },
  decorators: [
    (Story) => (
      <StoryProviders>
        <Story />
      </StoryProviders>
    ),
  ],
  title: "Pages/AdminSendNotificationPage",
} satisfies Meta<typeof AdminSendNotificationContent>;
export default meta;
/** Send-page story contract. */
type Story = StoryObj<typeof meta>;

/** Sends to one chosen user, then clears the form for the next message. */
export const ChosenUsers: Story = {
  /**
   * Searches, chooses a user, and sends.
   *
   * @param root0 - Story interaction context.
   * @param root0.canvas - Story canvas queries.
   * @param root0.userEvent - Story user events.
   */
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      canvas.getByLabelText(copy("recipientSearchLabel")),
      "target",
    );
    await userEvent.click(
      canvas.getByRole("button", {
        name: formatTranslation("web.action.search", {}, "en-US"),
      }),
    );
    await userEvent.click(
      await canvas.findByRole("button", { name: /Target user/ }),
    );
    await expect(
      canvas.getByRole("button", {
        name: copy("removeRecipient", { name: "Target user" }),
      }),
    ).toBeVisible();
    await userEvent.type(canvas.getByLabelText(copy("titleLabel")), "Hello");
    await userEvent.type(
      canvas.getByRole("textbox", { name: copy("messageLabel") }),
      "Welcome back.",
    );
    await userEvent.click(canvas.getByRole("button", { name: copy("submit") }));
    await waitFor(() =>
      expect(sendStaffNotification).toHaveBeenCalledWith({
        data: {
          audience: { clerkIds: ["target_user"], type: "users" },
          message: "Welcome back.",
          sendId,
          title: "Hello",
        },
      }),
    );
    await expect(
      await canvas.findByText(copy("success", { count: 1 })),
    ).toBeVisible();
    await expect(canvas.getByLabelText(copy("titleLabel"))).toHaveValue("");
  },
};

/** Everyone sends wait for an explicit confirmation. */
export const EveryoneConfirmation: Story = {
  /**
   * Picks everyone, cancels once, then confirms.
   *
   * @param root0 - Story interaction context.
   * @param root0.canvas - Story canvas queries.
   * @param root0.userEvent - Story user events.
   */
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: copy("audienceEveryone") }),
    );
    await expect(canvas.getByText(copy("audienceEveryoneHelp"))).toBeVisible();
    await userEvent.type(canvas.getByLabelText(copy("titleLabel")), "Update");
    await userEvent.type(
      canvas.getByRole("textbox", { name: copy("messageLabel") }),
      "New features.",
    );
    await userEvent.click(canvas.getByRole("button", { name: copy("submit") }));
    await expect(
      canvas.getByRole("alertdialog", { name: copy("confirmEveryone.title") }),
    ).toBeVisible();
    await expect(sendStaffNotification).not.toHaveBeenCalled();
    await expect(canvas.getByLabelText(copy("titleLabel"))).toBeDisabled();
    const cancel = canvas.getByRole("button", {
      name: formatTranslation("action.cancel", {}, "en-US"),
    });
    await expect(cancel).toHaveFocus();
    await userEvent.click(cancel);
    await expect(
      canvas.getByRole("button", { name: copy("submit") }),
    ).toHaveFocus();
    await userEvent.click(canvas.getByRole("button", { name: copy("submit") }));
    await userEvent.click(
      canvas.getByRole("button", { name: copy("confirmEveryone.confirm") }),
    );
    await waitFor(() =>
      expect(sendStaffNotification).toHaveBeenCalledWith({
        data: {
          audience: { type: "everyone" },
          message: "New features.",
          sendId,
          title: "Update",
        },
      }),
    );
  },
};

/** A failed send keeps the draft; an unchanged retry reuses its send ID, a changed one does not. */
export const SendError: Story = {
  args: {
    /**
     * Creates a fresh send ID per message.
     *
     * @returns A UUID.
     */
    sendId: () => crypto.randomUUID(),
  },
  /** Rejects the send. */
  beforeEach: () => {
    mocked(sendStaffNotification).mockRejectedValue(new Error(copy("failure")));
  },
  /**
   * Sends to everyone and checks the failure keeps the draft.
   *
   * @param root0 - Story interaction context.
   * @param root0.canvas - Story canvas queries.
   * @param root0.userEvent - Story user events.
   */
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: copy("audienceEveryone") }),
    );
    await userEvent.type(canvas.getByLabelText(copy("titleLabel")), "Update");
    await userEvent.type(
      canvas.getByRole("textbox", { name: copy("messageLabel") }),
      "Body",
    );
    await userEvent.click(canvas.getByRole("button", { name: copy("submit") }));
    await userEvent.click(
      canvas.getByRole("button", { name: copy("confirmEveryone.confirm") }),
    );
    await expect(await canvas.findByText(copy("failure"))).toBeVisible();
    await expect(canvas.getByLabelText(copy("titleLabel"))).toHaveValue(
      "Update",
    );
    /**
     * Sends the current text to everyone through the confirmation.
     *
     * @returns Completion after the next send call.
     */
    const resend = async () => {
      const calls = mocked(sendStaffNotification).mock.calls.length;
      await userEvent.click(
        canvas.getByRole("button", { name: copy("submit") }),
      );
      await userEvent.click(
        canvas.getByRole("button", { name: copy("confirmEveryone.confirm") }),
      );
      await waitFor(() =>
        expect(sendStaffNotification).toHaveBeenCalledTimes(calls + 1),
      );
    };
    await resend();
    await userEvent.type(canvas.getByLabelText(copy("titleLabel")), "d");
    await resend();
    const ids = mocked(sendStaffNotification).mock.calls.map(
      ([input]) => (input?.data as StaffNotificationRequest).sendId,
    );
    await expect(ids[1]).toBe(ids[0]);
    await expect(ids[2]).not.toBe(ids[1]);
  },
};

/** Missing text and recipients show inline errors and send nothing. */
export const Required: Story = {
  /**
   * Submits an empty form, then text without recipients.
   *
   * @param root0 - Story interaction context.
   * @param root0.canvas - Story canvas queries.
   * @param root0.userEvent - Story user events.
   */
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: copy("submit") }));
    await expect(await canvas.findByText(copy("titleRequired"))).toBeVisible();
    await expect(canvas.getByText(copy("messageRequired"))).toBeVisible();
    await userEvent.type(canvas.getByLabelText(copy("titleLabel")), "Hello");
    await userEvent.type(
      canvas.getByRole("textbox", { name: copy("messageLabel") }),
      "Body",
    );
    await userEvent.click(canvas.getByRole("button", { name: copy("submit") }));
    await expect(
      await canvas.findByText(copy("recipientRequired")),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("textbox", { name: copy("messageLabel") }),
    );
    await userEvent.paste("x".repeat(5001));
    await userEvent.click(canvas.getByRole("button", { name: copy("submit") }));
    await expect(
      await canvas.findByText(
        formatTranslation(
          "web.admin.notifications.send.messageTooLong",
          {},
          "en-US",
        ),
      ),
    ).toBeVisible();
    await expect(sendStaffNotification).not.toHaveBeenCalled();
  },
};
