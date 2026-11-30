import type { Meta, StoryObj } from "@storybook/tanstack-react";
import { expect, fireEvent, waitFor, within } from "storybook/test";
import { mockStoryRole, StoryProviders } from "../../.storybook/story-fixtures";
import { ProductEditor, ProductFormPage } from "./catalog-form-pages";
import {
  bockNibFixture,
  fountainCatalogOptions,
  fountainPenFixture,
} from "./fountain-pen-test-fixtures";

/** Focused authoring stories use the same form and reference data as the routes. */
const meta = {
  component: ProductEditor,
  args: {
    initialProduct: fountainPenFixture,
    productTypeSlug: "fountain-pen",
    options: fountainCatalogOptions,
  },
  /** Installs the signed-in editor role for authoring.
   * @returns Completion after configuring the authentication mocks.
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
  title: "Components/FountainPenModelEditor",
} satisfies Meta<typeof ProductEditor>;
export default meta;
/** Story contract for the complete model editor. */
type Story = StoryObj<typeof meta>;

/** Compatible nib options can be added through the existing searchable control. */
export const CompatibleNibOptions: Story = {
  /**
   * Removes and restores an explicit nib option using its maker-specific name.
   * @param context - Story interaction driver and accessible queries.
   */
  play: async ({ canvas, canvasElement, userEvent }) => {
    const section = within(
      canvas.getByRole("group", { name: "Nib and section options" }),
    );
    await userEvent.click(
      section.getByRole("button", { name: "Remove Bock 250 Titanium" }),
    );
    await userEvent.click(
      section.getByRole("button", { name: "Add nib option" }),
    );
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole("option", { name: "Bock 250 Titanium" }),
    );
    await expect(
      section.getByRole("button", { name: "Remove Bock 250 Titanium" }),
    ).toBeVisible();
  },
};

/** Section edits commit on Save and discard changes on Escape. */
export const SectionEditing: Story = {
  /**
   * Adds, edits and removes a grip section while preserving focus and the parent draft.
   * @param context - Story interaction driver and accessible queries.
   * @rejects When expected section actions or saved sections are missing.
   */
  play: async ({ canvas, canvasElement, userEvent }) => {
    const page = within(canvasElement.ownerDocument.body);
    const edit = canvas.getAllByRole("button", {
      name: "Edit section option",
    })[0];
    if (!edit) throw new Error("Missing section editor action");
    await userEvent.click(edit);
    let dialog = within(
      await page.findByRole("dialog", { name: "Edit section option" }),
    );
    await userEvent.clear(
      dialog.getByRole("textbox", { name: "Section name" }),
    );
    await userEvent.type(
      dialog.getByRole("textbox", { name: "Section name" }),
      "Discarded section",
    );
    fireEvent(
      await page.findByRole("dialog", { name: "Edit section option" }),
      new Event("cancel", { cancelable: true }),
    );
    await waitFor(() => expect(edit).toHaveFocus());
    await expect(
      canvas.getByRole("heading", { name: "Spiral section" }),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Add section option" }),
    );
    dialog = within(
      await page.findByRole("dialog", { name: "Add section option" }),
    );
    await userEvent.type(
      dialog.getByRole("textbox", { name: "Section name" }),
      "Taper section",
    );
    await userEvent.click(
      dialog.getByRole("combobox", { name: "Mounting interface" }),
    );
    await userEvent.click(
      await page.findByRole("option", { name: "JoWo #6 housing" }),
    );
    await userEvent.click(
      dialog.getByRole("combobox", { name: "Included nib" }),
    );
    await userEvent.click(
      await page.findByRole("option", { name: "FPR #6 JoWo-compatible Steel" }),
    );
    await userEvent.click(
      dialog.getByRole("combobox", { name: "Compatible nib models" }),
    );
    await userEvent.click(
      await page.findByRole("option", { name: "FPR #6 JoWo-compatible Steel" }),
    );
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    const section = canvas.getByRole("heading", {
      name: "Taper section",
    }).parentElement;
    if (!section) throw new Error("Missing saved section");
    await userEvent.click(
      within(section).getByRole("button", { name: "Edit section option" }),
    );
    dialog = within(
      await page.findByRole("dialog", { name: "Edit section option" }),
    );
    await expect(
      dialog.getByRole("combobox", { name: "Mounting interface" }),
    ).toHaveValue("JoWo #6 housing");
    await expect(
      dialog.getByRole("button", {
        name: "Remove FPR #6 JoWo-compatible Steel",
      }),
    ).toBeVisible();
    await userEvent.clear(
      dialog.getByRole("textbox", { name: "Section name" }),
    );
    await userEvent.type(
      dialog.getByRole("textbox", { name: "Section name" }),
      "Edited taper section",
    );
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    const edited = canvas.getByRole("heading", {
      name: "Edited taper section",
    }).parentElement;
    if (!edited) throw new Error("Missing edited section");
    await userEvent.click(
      within(edited).getByRole("button", { name: "Remove section option" }),
    );
    await expect(
      canvas.queryByRole("heading", { name: "Edited taper section" }),
    ).not.toBeInTheDocument();
    await expect(canvas.getByRole("textbox", { name: "Name" })).toHaveValue(
      "OG3",
    );
  },
};

/** Capabilities remain independent while C/C shows only connector and length facts. */
export const CapabilitiesAndFilling: Story = {
  /**
   * Uses keyboard selection and checks hidden compatibility is cleared after C/C removal.
   * @param context - Story interaction driver and accessible queries.
   */
  play: async ({ canvas, canvasElement, userEvent }) => {
    const postable = canvas.getByRole("combobox", { name: "Postable" });
    await expect(postable).toHaveValue("Unknown");
    await userEvent.click(postable);
    await userEvent.clear(postable);
    await expect(postable).toHaveValue("");
    await userEvent.type(postable, "Yes");
    await expect(postable).toHaveValue("Yes");
    await within(canvasElement.ownerDocument.body).findByRole("option", {
      name: "Yes",
    });
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(postable).toHaveValue("Yes"));
    await expect(
      canvas.getByRole("combobox", { name: "Owner-replaceable nib" }),
    ).toHaveValue("Unknown");
    const page = within(canvasElement.ownerDocument.body);
    const replaceable = canvas.getByRole("combobox", {
      name: "Owner-replaceable nib",
    });
    await userEvent.click(replaceable);
    await userEvent.clear(replaceable);
    await userEvent.type(replaceable, "No");
    await page.findByRole("option", { name: "No" });
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await waitFor(() => expect(replaceable).toHaveValue("No"));
    await userEvent.click(
      canvas.getByRole("button", { name: "Remove Cartridge/converter" }),
    );
    await expect(
      canvas.queryByRole("combobox", { name: "Connector family" }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("combobox", { name: "Cartridge/converter length" }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Supported filling mechanisms" }),
    );
    await userEvent.click(
      await page.findByRole("option", { name: "Cartridge/converter" }),
    );
    await expect(
      canvas.getByRole("combobox", { name: "Connector family" }),
    ).toHaveValue("");
    await expect(
      canvas.getByRole("combobox", { name: "Cartridge/converter length" }),
    ).toHaveValue("");
  },
};

/** Plating and base material remain separate and maker-specific units retain the same controls. */
export const NibPlatingAndMaterial: Story = {
  args: { productTypeSlug: "nib", initialProduct: bockNibFixture },
  /**
   * Edits plating, canonical form and base material through their shared controls.
   * @param context - Story interaction driver and accessible queries.
   */
  play: async ({ canvas, canvasElement, userEvent }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("combobox", { name: "Nib form" }));
    await userEvent.click(
      await page.findByRole("option", { name: "Maker-specific complete unit" }),
    );
    await expect(
      canvas.getByRole("textbox", { name: "Manufacturer size code" }),
    ).toHaveValue("250");
    await userEvent.click(canvas.getByRole("button", { name: "Remove Full" }));
    await expect(
      canvas.getByRole("button", { name: "Remove Two-tone" }),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Offered plating styles" }),
    );
    await userEvent.click(await page.findByRole("option", { name: "Partial" }));
    await expect(
      canvas.getByRole("button", { name: "Remove Partial" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("combobox", { name: "Default feed material" }),
    ).toHaveValue("Plastic");
    await userEvent.click(
      canvas.getByRole("button", { name: "Edit material combination" }),
    );
    const material = within(
      await page.findByRole("dialog", { name: "Material option" }),
    );
    await expect(
      material.getByRole("combobox", { name: "Material 1" }),
    ).toHaveValue("Titanium");
    await expect(
      material.getByRole("button", {
        name: "Add another material to this option",
      }),
    ).toBeDisabled();
    await userEvent.click(material.getByRole("button", { name: "Cancel" }));
    await expect(
      canvas.getByRole("button", { name: "Remove Rhodium" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Add material option" }),
    ).toBeDisabled();
  },
};

/** Narrow grip-section editing keeps the parent draft and returns focus after Escape. */
export const MobileSection: Story = {
  parameters: { viewport: { defaultViewport: "mobile" } },
  /**
   * Opens the mobile sheet and verifies focus restoration and horizontal fit.
   * @param context - Story interaction driver and accessible queries.
   */
  play: async ({ canvas, canvasElement, userEvent }) => {
    const add = canvas.getByRole("button", { name: "Add section option" });
    await userEvent.click(add);
    const dialog = await within(canvasElement.ownerDocument.body).findByRole(
      "dialog",
      { name: "Add section option" },
    );
    await expect(dialog.tagName).not.toBe("DIALOG");
    await waitFor(() =>
      expect(dialog.getBoundingClientRect().right).toBeLessThanOrEqual(390),
    );
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: "Section name" }),
      "Canceled",
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(add).toHaveFocus());
    await expect(
      canvas.queryByRole("heading", { name: "Canceled" }),
    ).not.toBeInTheDocument();
    await expect(canvas.getByRole("textbox", { name: "Name" })).toHaveValue(
      "OG3",
    );
  },
};

/**
 * Builds one approved create/edit screen at a specified viewport width.
 * @param nib - Whether this scenario authors a nib instead of a fountain pen.
 * @param editing - Whether the model already exists.
 * @param viewport - Approved desktop, tablet or mobile dimensions.
 * @returns The complete route-form layout scenario.
 */
function layoutStory(
  nib: boolean,
  editing: boolean,
  viewport: "desktop" | "tablet" | "mobile",
): Story {
  return {
    args: {
      productTypeSlug: nib ? "nib" : "fountain-pen",
      initialProduct: editing
        ? nib
          ? bockNibFixture
          : fountainPenFixture
        : undefined,
    },
    parameters: { viewport: { defaultViewport: viewport } },
    /**
     * Uses the same page composition as the create and edit routes.
     * @param args - Editor inputs for this scenario.
     * @returns The shared model form page.
     */
    render: (args) => (
      <ProductFormPage
        initialProduct={args.initialProduct}
        initialProductTypeSlug={args.productTypeSlug}
        options={args.options}
      />
    ),
    /**
     * Verifies stacking, shared controls, disabled slugs and horizontal fit.
     * @param context - Story interaction driver and accessible queries.
     * @rejects When the model form or its columns are missing.
     */
    play: async ({ canvas, canvasElement }) => {
      await expect(window.innerWidth).toBe(
        viewport === "desktop" ? 1440 : viewport === "tablet" ? 834 : 390,
      );
      const name = canvas.getByRole("textbox", { name: "Name" });
      const form = name.closest("form");
      if (!form) throw new Error("Missing model form");
      const left = form.children[0]?.getBoundingClientRect();
      const right = form.children[1]?.getBoundingClientRect();
      if (!left || !right) throw new Error("Missing form columns");
      if (viewport === "desktop")
        await expect(right.left).toBeGreaterThan(left.right);
      else await expect(right.top).toBeGreaterThanOrEqual(left.bottom);
      await expect(
        canvas.getByRole("textbox", { name: "Slug" }),
      ).toBeDisabled();
      await expect(
        canvas.getByRole("button", {
          name: editing
            ? "Save changes"
            : nib
              ? "Create nib"
              : "Create fountain pen",
        }),
      ).toBeVisible();
      await expect(
        canvas.getByRole("button", { name: "Visual" }),
      ).toBeVisible();
      await expect(canvas.getByText("Images", { exact: true })).toBeVisible();
      await expect(
        canvasElement.ownerDocument.documentElement.scrollWidth,
      ).toBeLessThanOrEqual(window.innerWidth);
    },
  };
}

/** Approved fountain-pen creation at desktop width. */
export const NewPenDesktop = layoutStory(false, false, "desktop");
/** Approved fountain-pen editing at desktop width. */
export const EditPenDesktop = layoutStory(false, true, "desktop");
/** Approved nib creation at desktop width. */
export const NewNibDesktop = layoutStory(true, false, "desktop");
/** Approved nib editing at desktop width. */
export const EditNibDesktop = layoutStory(true, true, "desktop");
/** Approved fountain-pen creation at tablet width. */
export const NewPenTablet = layoutStory(false, false, "tablet");
/** Approved fountain-pen editing at tablet width. */
export const EditPenTablet = layoutStory(false, true, "tablet");
/** Approved nib creation at tablet width. */
export const NewNibTablet = layoutStory(true, false, "tablet");
/** Approved nib editing at tablet width. */
export const EditNibTablet = layoutStory(true, true, "tablet");
/** Approved fountain-pen creation at mobile width. */
export const NewPenMobile = layoutStory(false, false, "mobile");
/** Approved fountain-pen editing at mobile width. */
export const EditPenMobile = layoutStory(false, true, "mobile");
/** Approved nib creation at mobile width. */
export const NewNibMobile = layoutStory(true, false, "mobile");
/** Approved nib editing at mobile width. */
export const EditNibMobile = layoutStory(true, true, "mobile");

/** Capless construction does not infer posting or owner serviceability. */
export const CaplessModel: Story = {
  /**
   * Selects a capless deployment while keeping capability answers independent.
   * @param context - Story interaction driver and accessible queries.
   */
  play: async ({ canvas, canvasElement, userEvent }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Cap closure" }),
    );
    await userEvent.click(await page.findByRole("option", { name: "Capless" }));
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Nib deployment" }),
    );
    await userEvent.click(
      await page.findByRole("option", { name: "Push-button" }),
    );
    await expect(
      canvas.getByRole("combobox", { name: "Postable" }),
    ).toHaveValue("Unknown");
    await expect(
      canvas.getByRole("combobox", { name: "Owner-replaceable nib" }),
    ).toHaveValue("Unknown");
    await userEvent.click(canvas.getByRole("combobox", { name: "Postable" }));
    await userEvent.click(await page.findByRole("option", { name: "Yes" }));
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Owner-replaceable nib" }),
    );
    await userEvent.click(await page.findByRole("option", { name: "No" }));
    await expect(
      canvas.getByRole("combobox", { name: "Postable" }),
    ).toHaveValue("Yes");
    await expect(
      canvas.getByRole("combobox", { name: "Cap closure" }),
    ).toHaveValue("Capless");
    await expect(
      canvas.getByRole("combobox", { name: "Nib deployment" }),
    ).toHaveValue("Push-button");
  },
};
