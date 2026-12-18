import type { Meta, StoryObj } from "@storybook/tanstack-react";
import { expect, within } from "storybook/test";
import type { NotificationsSnapshot } from "@/lib/notifications";
import { mockStoryRole, StoryProviders } from "../../.storybook/story-fixtures";
import { NotificationsPage } from "./notifications-page";

/** Notifications that cover unread, read, and Markdown messages. */
const items: NotificationsSnapshot["items"] = [
  {
    createdAt: "2026-12-17T15:30:00Z",
    id: 3,
    message: "Your pen **Kaweco Sport** was approved.",
    read: false,
    title: "Product approved",
  },
  {
    createdAt: "2026-12-16T09:00:00Z",
    id: 2,
    message:
      "Read the [release notes](/changelog):\n\n- Faster search\n- New filters",
    read: true,
    title: "What's new",
  },
  {
    createdAt: "2026-12-15T09:00:00Z",
    id: 1,
    message:
      'Safe text <script>window.unsafe = true</script> [bad link](javascript:alert(1)) <img src=x onerror="window.unsafe = true">',
    read: true,
    title: "Unsafe Markdown",
  },
];

/** Storybook metadata for the notifications page. */
const meta = {
  /**
   * Signs in the story user that owns the fixture page.
   *
   * @returns Nothing.
   */
  beforeEach: () => mockStoryRole("user"),
  component: NotificationsPage,
  decorators: [
    (Story) => (
      <StoryProviders>
        <Story />
      </StoryProviders>
    ),
  ],
  parameters: { layout: "fullscreen" },
  title: "Pages/NotificationsPage",
} satisfies Meta<typeof NotificationsPage>;

export default meta;
/** Notifications page story shape. */
type Story = StoryObj<typeof meta>;

/** No notifications yet. */
export const Empty: Story = {
  args: { actorId: "story-user", items: [], page: 1, pageCount: 1 },
  /**
   * Checks the empty state and the absent pagination.
   *
   * @param root0 - Story interaction context.
   */
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("You have no notifications.")).toBeVisible();
    await expect(
      canvas.queryByRole("navigation", { name: /page/i }),
    ).toBeNull();
  },
};

/** One page with read and unread notifications. */
export const OnePage: Story = {
  args: { actorId: "story-user", items, page: 1, pageCount: 1 },
  /**
   * Checks titles, the unread badge, and rendered Markdown.
   *
   * @param root0 - Story interaction context.
   */
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("heading", { name: "Product approved" }),
    ).toBeVisible();
    await expect(canvas.getAllByText("Unread")).toHaveLength(1);
    await expect(
      canvasElement.querySelector("script, img[onerror]"),
    ).toBeNull();
    await expect(
      canvasElement.querySelector('a[href^="javascript:"]'),
    ).toBeNull();
    await expect(
      canvas.getByRole("link", { name: "release notes" }),
    ).toBeVisible();
  },
};

/** Middle page of several, with both page links enabled. */
export const SeveralPages: Story = {
  args: { actorId: "story-user", items, page: 2, pageCount: 3 },
  /**
   * Checks the page status and both page links.
   *
   * @param root0 - Story interaction context.
   */
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Page 2 of 3")).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Next page" }),
    ).toHaveAttribute("href", "/user/notifications?page=3");
    await expect(
      canvas.getByRole("button", { name: "Previous page" }),
    ).toHaveAttribute("href", "/user/notifications");
  },
};

/** Data loaded for another account renders nothing after an account switch. */
export const OtherAccount: Story = {
  args: { actorId: "someone-else", items, page: 1, pageCount: 1 },
  /**
   * Checks that no notification text renders.
   *
   * @param root0 - Story interaction context.
   */
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByText("Product approved"),
    ).toBeNull();
  },
};
