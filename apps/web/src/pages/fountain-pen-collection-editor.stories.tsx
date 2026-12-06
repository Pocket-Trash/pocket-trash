import type { UserCollectionSummary } from "@package/services";
import { formatTranslation } from "@pocket-trash/localizations";
import type { Meta, StoryObj } from "@storybook/tanstack-react";
import { expect, waitFor, within } from "storybook/test";
import { mockStoryRole, StoryProviders } from "../../.storybook/story-fixtures";
import { CollectionAddPage, CollectionEditPage } from "./catalog-form-pages";
import { collectionFixture } from "./catalog-test-fixtures";
import {
  fountainPenItemDefaults,
  nibItemDefaults,
} from "./fountain-pen-collection";
import {
  bockNibFixture,
  fountainCatalogOptions,
  fountainPenFixture,
  jowoNibFixture,
} from "./fountain-pen-test-fixtures";

/** Owner's ordinary destination reused by all four complete collection screens. */
const collection: UserCollectionSummary = {
  id: 1000,
  name: "Everyday writing",
  description: null,
  summary: null,
  isPrivate: false,
  isAdminPrivate: false,
  ownerUserId: 1,
  itemCount: 2,
  coverImage: null,
  coverImages: [],
  createdAt: new Date(0),
  updatedAt: new Date(0),
};
/** Available independently owned nib; its catalog model remains material-specific. */
const ownedNib = {
  ...collectionFixture(80, jowoNibFixture, 1013),
  ownerClerkId: "story-user",
  isOwner: true,
  nib: nibItemDefaults(jowoNibFixture),
};
/** Existing pen with an independently saved installed nib. */
const ownedPen = {
  ...collectionFixture(42, fountainPenFixture, 1003),
  ownerClerkId: "story-user",
  isOwner: true,
  fountainPen: fountainPenItemDefaults(fountainPenFixture),
};
/** These pages use route-owned form state, shared appearance, metadata and upload controls. */
const meta = {
  component: CollectionAddPage,
  args: {
    collections: [collection],
    defaultCollectionName: null,
    initialProductId: fountainPenFixture.id,
    options: fountainCatalogOptions,
    ownedItems: [ownedNib],
    products: [fountainPenFixture, bockNibFixture, jowoNibFixture],
  },
  /** Provides the same signed-in owner identity used by the item fixtures.
   * @returns Restoration of the previous story role.
   */
  beforeEach: () => mockStoryRole("editor"),
  decorators: [
    (Story) => (
      <StoryProviders>
        <Story />
      </StoryProviders>
    ),
  ],
  parameters: {
    layout: "fullscreen",
    viewport: {
      defaultViewport: "desktop",
      options: {
        desktop: {
          name: "Desktop 1440",
          styles: { width: "1440px", height: "1000px" },
        },
        tablet: {
          name: "Tablet 834",
          styles: { width: "834px", height: "1000px" },
        },
        mobile: {
          name: "Mobile 390",
          styles: { width: "390px", height: "844px" },
        },
      },
    },
  },
  title: "Components/FountainPenCollectionEditor",
} satisfies Meta<typeof CollectionAddPage>;
export default meta;
/** Complete create/edit collection scenarios. */
type Story = StoryObj<typeof meta>;

/** Builds one approved owned-item screen at an actual desktop/tablet/mobile viewport.
 * @param nib - Whether the screen records a material-specific nib.
 * @param editing - Whether an existing owned item is edited.
 * @param viewport - Approved viewport dimensions.
 * @returns One route-form layout and accessibility scenario.
 */
function layoutStory(
  nib: boolean,
  editing: boolean,
  viewport: "desktop" | "tablet" | "mobile",
): Story {
  const product = nib ? bockNibFixture : fountainPenFixture;
  return {
    args: { initialProductId: product.id },
    parameters: { viewport: { defaultViewport: viewport } },
    /** Renders the actual route editor without replacing its shared controls.
     * @param args - Canonical route choices.
     * @returns The existing create or edit page.
     */
    render: (args) =>
      editing ? (
        <CollectionEditPage
          item={
            nib
              ? {
                  ...collectionFixture(81, bockNibFixture, 1013),
                  ownerClerkId: "story-user",
                  isOwner: true,
                  nib: nibItemDefaults(bockNibFixture),
                }
              : ownedPen
          }
          product={product}
          catalogProducts={args.products}
          collections={args.collections}
          options={args.options}
          ownedButtons={[]}
          buttonProducts={[]}
          ownedItems={args.ownedItems}
        />
      ) : (
        <CollectionAddPage {...args} />
      ),
    /** Checks the shared editor, actual plating placement, uploader and narrow-first fit.
     * @param context - Browser canvas and accessible queries.
     * @rejects When an approved control or responsive layout is missing.
     */
    play: async ({ canvas, canvasElement }) => {
      await expect(window.innerWidth).toBe(
        viewport === "desktop" ? 1440 : viewport === "tablet" ? 834 : 390,
      );
      await expect(
        canvas.getByRole("textbox", { name: "Display name" }),
      ).toBeVisible();
      await expect(
        canvas.getByRole("button", { name: "Visual" }),
      ).toBeVisible();
      await expect(
        canvas.getByRole("button", { name: "Source" }),
      ).toBeVisible();
      await expect(
        canvas.getByRole("switch", { name: "Public" }),
      ).toBeVisible();
      await expect(
        canvas.getByRole("button", {
          name: editing ? "Save changes" : "Add to collection",
        }),
      ).toBeVisible();
      const appearance = canvas.getByRole("group", {
        name: formatTranslation(
          "web.collections.itemDetails.materialsAndFinish",
          { name: product.name },
          "en-US",
        ),
      });
      if (nib) {
        await expect(
          within(appearance).getByRole("group", {
            name: "Plating",
          }),
        ).toBeVisible();
        await expect(
          canvas.getByRole("group", { name: "Feed and housing" }),
        ).toBeVisible();
      } else
        await expect(
          canvas.getByRole("group", { name: "Nib setup" }),
        ).toBeVisible();
      const imageUpload = canvasElement.querySelector(
        `label[for="${editing ? "collection-edit-images" : "collection-item-images"}"]`,
      );
      await expect(imageUpload).toBeVisible();
      await expect(imageUpload).toHaveTextContent(
        formatTranslation("web.resources.upload.browseFiles", {}, "en-US"),
      );
      await expect(canvasElement.querySelector("select")).toBeNull();
      await expect(
        canvasElement.ownerDocument.documentElement.scrollWidth,
      ).toBeLessThanOrEqual(window.innerWidth);
    },
  };
}

/** Approved desktop create pen screen. */
export const AddPenDesktop = layoutStory(false, false, "desktop");
/** Approved desktop edit pen screen. */
export const EditPenDesktop = layoutStory(false, true, "desktop");
/** Approved desktop create nib screen. */
export const AddNibDesktop = layoutStory(true, false, "desktop");
/** Approved desktop edit nib screen. */
export const EditNibDesktop = layoutStory(true, true, "desktop");
/** Approved tablet create pen screen. */
export const AddPenTablet = layoutStory(false, false, "tablet");
/** Approved tablet edit pen screen. */
export const EditPenTablet = layoutStory(false, true, "tablet");
/** Approved tablet create nib screen. */
export const AddNibTablet = layoutStory(true, false, "tablet");
/** Approved tablet edit nib screen. */
export const EditNibTablet = layoutStory(true, true, "tablet");
/** Approved mobile create pen screen. */
export const AddPenMobile = layoutStory(false, false, "mobile");
/** Approved mobile edit pen screen. */
export const EditPenMobile = layoutStory(false, true, "mobile");
/** Approved mobile create nib screen. */
export const AddNibMobile = layoutStory(true, false, "mobile");
/** Approved mobile edit nib screen. */
export const EditNibMobile = layoutStory(true, true, "mobile");

/** All installed-nib modes are controlled selections, and bare sections never use Default nib. */
export const NibModes: Story = {
  /** Preserves owned choice across section changes and supports an explicit empty installation.
   * @param context - Browser interactions and accessible queries.
   */
  play: async ({ canvas, canvasElement, userEvent }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Installed nib" }),
    );
    await userEvent.click(
      await page.findByRole("option", { name: "Owned nib" }),
    );
    await userEvent.click(canvas.getByRole("combobox", { name: "Owned nib" }));
    await userEvent.click(
      await page.findByRole("option", {
        name: ownedNib.displayName,
      }),
    );
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Fitted section" }),
    );
    await userEvent.click(
      await page.findByRole("option", { name: "Bock section" }),
    );
    await expect(
      canvas.getByRole("combobox", { name: "Owned nib" }),
    ).toHaveValue(ownedNib.displayName);
    const confirm = canvas.getByRole("switch", {
      name: "Confirm a customized fit",
    });
    await expect(confirm).not.toBeChecked();
    await userEvent.click(confirm);
    await expect(confirm).toBeChecked();
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Installed nib" }),
    );
    await userEvent.click(
      await page.findByRole("option", {
        name: "No nib installed",
      }),
    );
    await expect(
      canvas.queryByRole("combobox", { name: "Owned nib" }),
    ).toBeNull();
    await expect(
      canvas.queryByRole("combobox", { name: "Writing width" }),
    ).toBeNull();
  },
};

/** Inline creation shares the actual form and modal focus/dismissal behavior. */
export const InlineNibCancel: Story = {
  parameters: { viewport: { defaultViewport: "mobile" } },
  /** Cancels via Escape and verifies that the parent draft and opener focus survive.
   * @param context - Real browser interactions.
   */
  play: async ({ canvas, canvasElement, userEvent }) => {
    const page = within(canvasElement.ownerDocument.body);
    const name = canvas.getByRole("textbox", { name: "Display name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Retained pen draft");
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Installed nib" }),
    );
    await userEvent.click(
      await page.findByRole("option", { name: "Owned nib" }),
    );
    const add = canvas.getByRole("button", { name: "Add nib" });
    await userEvent.click(add);
    const dialog = await page.findByRole("dialog", {
      name: "Add nib",
    });
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: bockNibFixture.name,
      }),
    );
    await expect(
      within(dialog).getByRole("button", {
        name: "Add nib and use it",
      }),
    ).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(page.queryByRole("dialog", { name: "Add nib" })).toBeNull(),
    );
    await expect(name).toHaveValue("Retained pen draft");
    await expect(add).toHaveFocus();
  },
};

/** Actual coatings and component upgrades remain independent of the fixed model base material. */
export const ActualNibPlating: Story = {
  args: { initialProductId: bockNibFixture.id },
  /** Selects two-tone plating and an ebonite feed through shared keyboard-operable controls.
   * @param context - Browser interactions and accessible queries.
   */
  play: async ({ canvas, canvasElement, userEvent }) => {
    const page = within(canvasElement.ownerDocument.body);
    const style = canvas.getByRole("combobox", {
      name: "Plating style",
    });
    await userEvent.clear(style);
    await userEvent.type(style, "Two-tone");
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(style).toHaveValue("Two-tone");
    await userEvent.click(
      canvas.getByRole("combobox", {
        name: formatTranslation("web.nib.bodyCoating", {}, "en-US"),
      }),
    );
    await userEvent.click(await page.findByRole("option", { name: "Rhodium" }));
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Feed material" }),
    );
    await userEvent.click(await page.findByRole("option", { name: "Ebonite" }));
    await expect(
      canvas.getByRole("combobox", { name: "Materials" }),
    ).toBeDisabled();
    await expect(
      canvas.getByRole("combobox", { name: "Housing material" }),
    ).toHaveValue("Plastic");
  },
};

/** Private collection and installed-part privacy remain visible and read-only. */
export const PrivateCollection: Story = {
  args: { collections: [{ ...collection, isPrivate: true }] },
  /** Checks the same locked Public control used by all existing collection forms.
   * @param context - Canvas queries.
   */
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("switch", { name: "Public" }),
    ).toHaveAttribute("aria-disabled", "true");
    await expect(
      canvas.getByRole("switch", { name: "Public" }),
    ).not.toBeChecked();
    await expect(
      canvas.getByText(
        "This collection is private, so this item cannot be made public here.",
      ),
    ).toBeVisible();
  },
};
