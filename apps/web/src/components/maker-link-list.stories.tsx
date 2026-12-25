import { type MakerLink, makerLinkKinds } from "@package/services/maker-links";
import type { Meta, StoryObj } from "@storybook/tanstack-react";
import { expect } from "storybook/test";
import { StoryProviders } from "../../.storybook/story-fixtures";
import { withThemePanels } from "../../.storybook/theme-panels";
import { MakerLinkList } from "./maker-link-list";

/** One link of every kind, without names. */
const everyKind: MakerLink[] = makerLinkKinds.map((kind) => ({
  kind,
  label: null,
  url: `https://${kind === "website" || kind === "other" ? "maker.example" : `${kind}.com`}/maker`,
}));

/** A maker's contact and links section. */
const meta = {
  args: {
    links: [],
    phone: null,
    rootUrl: "https://www.harbourtitanium.example/",
  },
  component: MakerLinkList,
  decorators: [
    (Story) => (
      <StoryProviders>
        <Story />
      </StoryProviders>
    ),
  ],
  title: "Components/MakerLinkList",
} satisfies Meta<typeof MakerLinkList>;
export default meta;
/** Maker link list story contract. */
type Story = StoryObj<typeof meta>;

/** Named links show their names; the main website comes first. */
export const WithNames: Story = {
  args: {
    links: [
      {
        kind: "instagram",
        label: "Seconds and B-stock",
        url: "https://instagram.com/harbourseconds",
      },
      {
        kind: "website",
        label: "Spring drop store",
        url: "https://shop.harbourtitanium.example",
      },
      {
        kind: "facebook",
        label: "Owners group",
        url: "https://facebook.com/groups/harbour",
      },
    ],
  },
  /**
   * Checks the order and the screen reader kind names.
   *
   * @param context - Story canvas.
   */
  play: async ({ canvas }) => {
    const links = canvas.getAllByRole("link");
    await expect(links.map((link) => link.textContent)).toEqual([
      "harbourtitanium.example",
      "Spring drop store",
      "Seconds and B-stock",
      "Owners group",
    ]);
    await expect(canvas.getByText("Instagram:", { exact: false })).toHaveClass(
      "sr-only",
    );
    for (const link of links) {
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
  },
};

/** Without names, the link text is the address without https://, www. or a trailing slash. */
export const WithoutNames: Story = {
  args: {
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://www.instagram.com/harbourtitanium/",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@harbourtitanium",
      },
    ],
  },
};

/** The phone comes first, as a `tel:` link, in both themes. */
export const WithPhone: Story = {
  args: {
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/harbourtitanium",
      },
    ],
    phone: { display: "+1 604 555 0142", e164: "+16045550142" },
  },
  decorators: [withThemePanels],
  parameters: {
    // The two panels repeat one section, so their landmark names match by design.
    a11y: { config: { rules: [{ enabled: false, id: "landmark-unique" }] } },
  },
  /**
   * Checks the phone line in the first panel.
   *
   * @param context - Story canvas.
   */
  play: async ({ canvas }) => {
    const [phone, website] = canvas.getAllByRole("link");
    await expect(phone).toHaveTextContent("+1 604 555 0142");
    await expect(phone).toHaveAttribute("href", "tel:+16045550142");
    await expect(phone).not.toHaveAttribute("target");
    await expect(website).toHaveTextContent("harbourtitanium.example");
    await expect(
      canvas.getAllByText("Phone:", { exact: false })[0],
    ).toHaveClass("sr-only");
  },
};

/** A phone alone still shows the section. */
export const PhoneOnly: Story = {
  args: {
    phone: { display: "+44 20 7946 0958", e164: "+442079460958" },
    rootUrl: null,
  },
  /**
   * Checks that the section shows with no links.
   *
   * @param context - Story canvas.
   */
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link")).toHaveAttribute(
      "href",
      "tel:+442079460958",
    );
  },
};

/** Every kind's icon, in both themes. */
export const EveryKind: Story = {
  args: { links: everyKind, rootUrl: null },
  decorators: [withThemePanels],
  parameters: {
    // The two panels repeat one section, so their landmark names match by design.
    a11y: { config: { rules: [{ enabled: false, id: "landmark-unique" }] } },
  },
};

/** Long addresses wrap inside a 390 px phone instead of scrolling sideways. */
export const LongUrlsOnPhone: Story = {
  args: {
    links: [
      {
        kind: "other",
        label: null,
        url: "https://maker.example/collections/limited-edition-titanium-bolt-action-pens-and-sliders-spring-2027",
      },
    ],
  },
  decorators: [
    (Story) => (
      <div className="w-[390px] p-4" data-testid="phone">
        <Story />
      </div>
    ),
  ],
  /**
   * Checks that nothing overflows the phone width.
   *
   * @param context - Story canvas.
   */
  play: async ({ canvas }) => {
    const phone = canvas.getByTestId("phone");
    await expect(phone.scrollWidth).toBeLessThanOrEqual(phone.clientWidth);
  },
};
