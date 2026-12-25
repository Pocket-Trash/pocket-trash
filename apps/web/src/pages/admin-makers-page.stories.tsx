import type { CatalogMaker } from "@package/services";
import type { Meta, StoryObj } from "@storybook/tanstack-react";
import { expect, mocked, waitFor } from "storybook/test";
import { saveAdminMaker } from "@/lib/catalog-api";
import { mockStoryRole, StoryProviders } from "../../.storybook/story-fixtures";
import { AdminMakerFormPage } from "./admin-makers-page";

/** Existing maker profile for edit and failure coverage. */
const maker: CatalogMaker = {
  id: 77,
  name: "Maker",
  slug: "maker",
  rootUrl: null,
  phone: null,
  description: "Maker profile.",
  images: [],
  links: [],
  logo: { dark: null, light: null },
  location: null,
};
/** Maker form setup using the existing shell, auth mocks, and editor. */
const meta = {
  component: AdminMakerFormPage,
  /** Configures an administrator and isolated save failures. */
  beforeEach: () => {
    mockStoryRole("admin");
    mocked(saveAdminMaker).mockRejectedValue(new Error("Offline"));
  },
  decorators: [
    (Story) => (
      <StoryProviders>
        <Story />
      </StoryProviders>
    ),
  ],
  title: "Components/AdminMakerFormPage",
} satisfies Meta<typeof AdminMakerFormPage>;
export default meta;
/** Maker form story contract. */
type Story = StoryObj<typeof meta>;
/** Blank create state with the existing native required name field. */
export const Add: Story = { args: {} };
/** Existing profile with a stable read-only slug. */
export const Edit: Story = { args: { maker } };

/** A maker with one saved logo, previewed on both themes' cards. */
export const EditWithLogo: Story = {
  args: {
    maker: {
      ...maker,
      logo: {
        dark: null,
        light: {
          height: 64,
          objectPath: "images/makers/logo.svg",
          url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='64'%3E%3Ctext x='0' y='46' font-family='sans-serif' font-size='44' font-weight='700' fill='%23c2410c'%3EKAP EDC%3C/text%3E%3C/svg%3E",
          width: 180,
        },
      },
    },
  },
};
/** Failed saves retain the actual editor's name/document draft. */
export const FailedSave: Story = {
  args: { maker },
  /**
   * Exercises save failure through the actual Markdown consumer.
   * @param context - Story interaction context.
   * @returns Completion after draft preservation is verified.
   */
  play: async ({ canvas, userEvent }) => {
    const save = canvas.getByRole("button", { name: "Save" });
    await waitFor(() => expect(save).toBeEnabled());
    const name = canvas.getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Updated maker");
    await userEvent.click(save);
    await waitFor(() => expect(saveAdminMaker).toHaveBeenCalled());
    await expect(canvas.getByRole("alert")).toBeVisible();
    await expect(name).toHaveValue("Updated maker");
    await expect(canvas.getByDisplayValue("maker")).toHaveAttribute("readonly");
    await expect(save).toBeEnabled();
  },
};
/** Maker whose address resolved to a pin. */
const locatedMaker: CatalogMaker = {
  ...maker,
  location: {
    city: "Hamilton",
    countryCode: "CA",
    latitude: 43.25672,
    longitude: -79.86913,
    postalCode: "L8P 4R5",
    region: "Ontario",
    street: "1 James St N",
  },
};
/** Saved address with its pin, OpenStreetMap link and credit. */
export const Located: Story = { args: { maker: locatedMaker } };
/** An address the lookup cannot find stays in the form with its error. */
export const LocationNotFound: Story = {
  args: { maker: locatedMaker },
  /**
   * Saves an unknown city and checks the country field error.
   * @param context - Story interaction context.
   * @returns Completion after the error and draft are verified.
   */
  play: async ({ canvas, userEvent }) => {
    mocked(saveAdminMaker).mockResolvedValue({
      fieldErrors: { countryCode: ["web.admin.makers.locationNotFound"] },
      formError: "web.catalog.error.form",
      ok: false,
      requiresConfirmation: false,
    });
    const save = canvas.getByRole("button", { name: "Save" });
    await waitFor(() => expect(save).toBeEnabled());
    const city = canvas.getByRole("textbox", { name: "City" });
    await userEvent.clear(city);
    await userEvent.type(city, "Nowhere");
    await userEvent.click(save);
    await expect(
      await canvas.findByText(
        "No place matches this address. Check the city, postal code and country.",
      ),
    ).toBeVisible();
    await expect(city).toHaveValue("Nowhere");
  },
};
/** A saved phone shows in international format; a server error sits under the field. */
export const PhoneError: Story = {
  args: {
    maker: {
      ...maker,
      phone: { display: "+1 604 555 0142", e164: "+16045550142" },
    },
  },
  /**
   * Saves a short number and checks the phone field error.
   * @param context - Story interaction context.
   * @returns Completion after the error and draft are verified.
   */
  play: async ({ canvas, userEvent }) => {
    mocked(saveAdminMaker).mockResolvedValue({
      fieldErrors: { phone: ["web.admin.makers.phoneInvalid"] },
      formError: "web.catalog.error.form",
      ok: false,
      requiresConfirmation: false,
    });
    const save = canvas.getByRole("button", { name: "Save" });
    await waitFor(() => expect(save).toBeEnabled());
    const phone = canvas.getByRole("textbox", { name: "Phone" });
    await expect(phone).toHaveAttribute("type", "tel");
    await expect(phone).toHaveValue("+1 604 555 0142");
    await userEvent.clear(phone);
    await userEvent.type(phone, "555 01");
    await userEvent.click(save);
    await waitFor(() =>
      expect(saveAdminMaker).toHaveBeenCalledWith({
        data: expect.objectContaining({ phone: "555 01" }),
      }),
    );
    await expect(
      await canvas.findByText("This isn't a valid phone number."),
    ).toBeVisible();
    await expect(phone).toHaveAttribute("aria-invalid", "true");
    await expect(phone).toHaveValue("555 01");
  },
};
/** Maker with a website and an Instagram link. */
const linkedMaker: CatalogMaker = {
  ...maker,
  links: [
    { kind: "website", label: "Shop", url: "https://shop.maker.test" },
    { kind: "instagram", label: null, url: "https://instagram.com/maker" },
  ],
};
/** "Add link" adds a row and focuses its URL; a pasted URL picks the kind. */
export const AddLink: Story = {
  args: { maker },
  /**
   * Adds a row and pastes an Instagram address into it.
   * @param context - Story interaction context.
   * @returns Completion after the kind is checked.
   */
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Add link" }));
    const url = canvas.getByRole("textbox", { name: "URL" });
    await waitFor(() => expect(url).toHaveFocus());
    await userEvent.paste("https://www.instagram.com/maker/");
    await expect(url).toHaveValue("https://www.instagram.com/maker/");
    await expect(canvas.getByRole("combobox", { name: "Kind" })).toHaveValue(
      "instagram",
    );
  },
};
/** Moving a row keeps focus on it; removing the last row focuses "Add link". */
export const MoveAndRemoveLinks: Story = {
  args: { maker: linkedMaker },
  /**
   * Moves the Instagram row up, then removes both rows.
   * @param context - Story interaction context.
   * @returns Completion after focus and order are checked.
   */
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Move link 2 up" }),
    );
    const urls = canvas.getAllByRole("textbox", { name: "URL" });
    await expect(urls[0]).toHaveValue("https://instagram.com/maker");
    await expect(urls[1]).toHaveValue("https://shop.maker.test");
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Move link 1 down" }),
      ).toHaveFocus(),
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Remove link 2" }),
    );
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Remove link 1" }),
      ).toHaveFocus(),
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Remove link 1" }),
    );
    await expect(canvas.queryByRole("textbox", { name: "URL" })).toBeNull();
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Add link" })).toHaveFocus(),
    );
  },
};
/** A URL that doesn't match its kind shows a row error and nothing saves. */
export const LinkErrors: Story = {
  args: { maker },
  /**
   * Saves an Instagram row that points somewhere else.
   * @param context - Story interaction context.
   * @returns Completion after the row error is checked.
   */
  play: async ({ canvas, userEvent }) => {
    const save = canvas.getByRole("button", { name: "Save" });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(canvas.getByRole("button", { name: "Add link" }));
    await userEvent.selectOptions(
      canvas.getByRole("combobox", { name: "Kind" }),
      "instagram",
    );
    const url = canvas.getByRole("textbox", { name: "URL" });
    await userEvent.type(url, "https://example.com");
    await userEvent.click(save);
    await expect(
      await canvas.findByText("This address isn't for Instagram."),
    ).toBeVisible();
    await expect(url).toHaveAttribute("aria-invalid", "true");
    await expect(saveAdminMaker).not.toHaveBeenCalled();
    // Choosing a kind that fits the address clears the row's error.
    await userEvent.selectOptions(
      canvas.getByRole("combobox", { name: "Kind" }),
      "website",
    );
    await expect(url).toHaveAttribute("aria-invalid", "false");
    await expect(canvas.queryByText(/This address isn't for/u)).toBeNull();
  },
};
