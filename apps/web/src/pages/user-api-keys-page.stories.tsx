import { ClerkLoading, useClerk } from "@clerk/tanstack-react-start";
import type { Meta, StoryObj } from "@storybook/tanstack-react";
import type { PropsWithChildren } from "react";
import { expect, fn, mocked, within } from "storybook/test";
import { setSidebarOpen } from "@/lib/ui-preferences";
import { mockStoryAuth, StoryProviders } from "../../.storybook/story-fixtures";
import { UserApiKeysPage } from "./user-api-keys-page";

/**
 * Renders the loading children, as Clerk does before it loads.
 *
 * @param props - Clerk loading props.
 * @param props.children - Loading content.
 * @returns The loading content.
 */
function LoadingChildren({ children }: PropsWithChildren) {
  return <>{children}</>;
}

/**
 * Configures Storybook coverage for the user API keys page.
 */
const meta = {
  /** Shows the loading state; Clerk's own panel needs a live Clerk instance. */
  beforeEach: () => {
    setSidebarOpen(true);
    mockStoryAuth();
    mocked(useClerk).mockReturnValue({
      signOut: fn(async () => undefined),
    } as unknown as ReturnType<typeof useClerk>);
    mocked(ClerkLoading).mockImplementation(LoadingChildren);
  },
  component: UserApiKeysPage,
  decorators: [
    (Story) => (
      <StoryProviders>
        <Story />
      </StoryProviders>
    ),
  ],
  parameters: { layout: "fullscreen" },
  title: "Pages/UserApiKeysPage",
} satisfies Meta<typeof UserApiKeysPage>;

export default meta;
/**
 * Storybook story contract for the user API keys page.
 */
type Story = StoryObj<typeof meta>;

/**
 * Shows the note, the API help link, and the sidebar link.
 */
export const Default: Story = {
  /**
   * Checks the note, the help link, and the sidebar link.
   *
   * @param context - Storybook play context.
   * @param context.canvas - Queries scoped to the rendered story canvas.
   * @returns A promise that resolves after the assertions pass.
   * @rejects {Error} If an assertion fails.
   */
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/An API key acts as you/u)).toBeVisible();
    await expect(
      canvas.getByRole("link", { name: "Learn how to use the API" }),
    ).toHaveAttribute("href", "/help/using-the-api");
    const navigation = within(canvas.getByRole("navigation", { name: "User" }));
    await expect(
      navigation.getByRole("link", { name: "API keys" }),
    ).toHaveAttribute("href", "/user/api-keys");
  },
};
