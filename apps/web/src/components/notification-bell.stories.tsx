import type { Meta, StoryObj } from "@storybook/tanstack-react";
import { expect, within } from "storybook/test";
import { StoryProviders } from "../../.storybook/story-fixtures";
import { NotificationBellLink } from "./notification-bell";

/** Storybook metadata for the header notification bell. */
const meta = {
  component: NotificationBellLink,
  decorators: [
    (Story) => (
      <StoryProviders>
        <div className="p-6">
          <Story />
        </div>
      </StoryProviders>
    ),
  ],
  title: "Components/NotificationBell",
} satisfies Meta<typeof NotificationBellLink>;

export default meta;
/** Notification bell story shape. */
type Story = StoryObj<typeof meta>;

/** No unread notifications: no badge, and the label still states zero. */
export const NoneUnread: Story = {
  args: { count: 0 },
  /**
   * Checks the zero label and the hidden badge.
   *
   * @param root0 - Story interaction context.
   */
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole("button", {
      name: "Notifications, unread: 0",
    });
    await expect(link).toHaveAttribute("href", "/user/notifications");
    await expect(link).not.toHaveTextContent(/\d/);
  },
};

/** A few unread notifications. */
export const SomeUnread: Story = {
  args: { count: 3 },
  /**
   * Checks the count label and badge.
   *
   * @param root0 - Story interaction context.
   */
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole("button", {
      name: "Notifications, unread: 3",
    });
    await expect(link).toHaveTextContent("3");
  },
};

/** More unread notifications than the badge shows. */
export const ManyUnread: Story = {
  args: { count: 120 },
  /**
   * Checks the capped badge keeps the exact count in the label.
   *
   * @param root0 - Story interaction context.
   */
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole("button", {
      name: "Notifications, unread: 120",
    });
    await expect(link).toHaveTextContent("99+");
  },
};

/** Count not loaded yet: plain label, no badge. */
export const Loading: Story = {
  args: { count: null },
  /**
   * Checks the fallback label.
   *
   * @param root0 - Story interaction context.
   */
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: "Notifications" }),
    ).toBeVisible();
  },
};
