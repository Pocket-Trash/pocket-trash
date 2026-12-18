import type { Meta, StoryObj } from "@storybook/tanstack-react";
import { expect, within } from "storybook/test";
import { StoryProviders } from "../../.storybook/story-fixtures";
import { NotificationToastMessage } from "./notification-toast";

/** Storybook metadata for the new-notification toast message. */
const meta = {
  component: NotificationToastMessage,
  decorators: [
    (Story) => (
      <StoryProviders>
        <div className="w-80 rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-lg">
          <Story />
        </div>
      </StoryProviders>
    ),
  ],
  title: "Components/NotificationToast",
} satisfies Meta<typeof NotificationToastMessage>;

export default meta;
/** Notification toast story shape. */
type Story = StoryObj<typeof meta>;

/** One new notification links to it by title. */
export const One: Story = {
  args: { claim: { count: 1, latest: { id: 42, title: "Product approved" } } },
  /**
   * Checks the title text and the link to that notification.
   *
   * @param root0 - Story interaction context.
   */
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("link", {
        name: "New notification: Product approved",
      }),
    ).toHaveAttribute("href", "/user/notifications#notification-42");
  },
};

/** Several new notifications link to the page with a count. */
export const Several: Story = {
  args: { claim: { count: 4, latest: { id: 42, title: "Product approved" } } },
  /**
   * Checks the count text and the link to the notifications page.
   *
   * @param root0 - Story interaction context.
   */
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("link", {
        name: "New notifications: 4. View them all.",
      }),
    ).toHaveAttribute("href", "/user/notifications");
  },
};
