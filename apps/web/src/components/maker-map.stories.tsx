import type { Meta, StoryObj } from "@storybook/tanstack-react";
import { useReducer } from "react";
import {
  expect,
  fireEvent,
  fn,
  mocked,
  userEvent,
  waitFor,
  within,
} from "storybook/test";
import { StoryProviders } from "../../.storybook/story-fixtures";
import { withThemePanels } from "../../.storybook/theme-panels";
import { MakerMap, type MakerMapProps } from "./maker-map";
import { mapMakerFixtures } from "./maker-map-fixtures";

/** Product types in chip order. */
const productTypes = [
  { name: "Pen", slug: "pen" },
  { name: "Fountain pen", slug: "fountain-pen" },
  { name: "Slider", slug: "slider" },
  { name: "Spinner", slug: "spinner" },
];

/**
 * Finds a fixture maker by slug.
 *
 * @param slug - Maker slug.
 * @returns The maker.
 * @throws When the fixture is missing.
 */
function fixture(slug: string) {
  const maker = mapMakerFixtures.find((m) => m.slug === slug);
  if (!maker) throw new Error(`Missing map fixture ${slug}.`);
  return maker;
}

/**
 * Reads where a marker sits on screen.
 *
 * @param element - Marker element.
 * @returns Its inline transform.
 */
function position(element: Element) {
  return (element as HTMLElement).style.transform;
}

/** Maker map with real d3-zoom gestures and grouping. */
const meta = {
  args: {
    home: mapMakerFixtures,
    makers: mapMakerFixtures,
    onViewSettled: fn(),
    productTypes,
  },
  component: MakerMap,
  decorators: [
    (Story) => (
      <StoryProviders>
        <div className="w-[min(100vw-2rem,960px)]">
          <Story />
        </div>
      </StoryProviders>
    ),
  ],
  parameters: { layout: "padded" },
  title: "Components/MakerMap",
} satisfies Meta<typeof MakerMap>;
export default meta;
/** Maker map story contract. */
type Story = StoryObj<typeof meta>;

/** Every fixture maker, fitted; nearby makers group and New Zealand shows. */
export const AllMakers: Story = {
  /**
   * Checks groups, a two-maker group and that mounting writes no view.
   *
   * @param context - Story canvas and args.
   */
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(
        canvas.getAllByRole("button", { name: /makers:/ }).length,
      ).toBeGreaterThan(0),
    );
    expect(
      canvas.getByRole("link", { name: /Magnus Pens, Mount Maunganui/ }),
    ).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(args.onViewSettled).not.toHaveBeenCalled();
  },
};

/** Both themes side by side. */
export const Themes: Story = {
  decorators: [withThemePanels],
  parameters: {
    // The two panels repeat one map, so their region names match by design.
    a11y: { config: { rules: [{ enabled: false, id: "landmark-unique" }] } },
  },
};

/** Same-spot makers at the closest zoom fan out with leader lines. */
export const SameSpot: Story = {
  args: {
    home: [fixture("maxmadco"), fixture("melrose-machine-works")],
    makers: [fixture("maxmadco"), fixture("melrose-machine-works")],
  },
  /**
   * Checks both pins render apart, each with a leader line.
   *
   * @param context - Story canvas.
   */
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const pins = { name: /, San Francisco/ };
    await waitFor(() =>
      expect(canvas.getAllByRole("link", pins)).toHaveLength(2),
    );
    const [a, b] = canvas.getAllByRole("link", pins);
    expect(a && b && position(a) !== position(b)).toBe(true);
    expect(canvasElement.querySelectorAll(".maker-map-leader")).toHaveLength(2);
  },
};

/** The wheel zooms, and the view settles once per gesture. */
export const WheelZoom: Story = {
  /**
   * Wheels in and checks one settled view.
   *
   * @param context - Story canvas and args.
   * @rejects When the map surface is missing.
   */
  play: async ({ args, canvasElement }) => {
    const surface = canvasElement.querySelector(".maker-map-surface");
    await waitFor(() =>
      expect(canvasElement.querySelector(".maker-map-marker")).not.toBeNull(),
    );
    if (!surface) throw new Error("No map surface.");
    const { height, left, top, width } = surface.getBoundingClientRect();
    fireEvent.wheel(surface, {
      clientX: left + width / 2,
      clientY: top + height / 2,
      deltaY: -400,
    });
    await waitFor(() => expect(args.onViewSettled).toHaveBeenCalledTimes(1));
    expect(
      mocked(args.onViewSettled)?.mock.calls[0]?.[0]?.zoom,
    ).toBeGreaterThan(0);
  },
};

/** Arrow keys pan once a control has focus. */
export const KeyboardPan: Story = {
  args: { initialView: { latitude: 40, longitude: -100, zoom: 4 } },
  /**
   * Presses the right arrow on the zoom-in control and checks the world moved.
   *
   * @param context - Story canvas.
   */
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    /**
     * Reads the world layer's transform.
     *
     * @returns The transform attribute.
     */
    const world = () =>
      canvasElement
        .querySelector(".maker-map-world g")
        ?.getAttribute("transform");
    await waitFor(() => expect(world()).toBeTruthy());
    const before = world();
    canvas.getByRole("button", { name: "Zoom in" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(world()).not.toBe(before));
  },
};

/** Enter on a group zooms in and moves focus to a marker inside it. */
export const EnterGroup: Story = {
  /**
   * Activates a group from the keyboard and checks where focus lands.
   *
   * @param context - Story canvas.
   * @rejects When the story renders no group.
   */
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [group] = await canvas.findAllByRole("button", { name: /makers:/ });
    if (!group) throw new Error("No group.");
    group.focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => {
      expect(group.isConnected).toBe(false);
      expect(document.activeElement).toHaveClass("maker-map-marker");
    });
  },
};

/** A pin's card names the maker, place and product types. */
export const PinCard: Story = {
  args: { home: [fixture("grimsmo")], makers: [fixture("grimsmo")] },
  /**
   * Hovers the pin and reads its card.
   *
   * @param context - Story canvas.
   */
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.hover(await canvas.findByRole("link", { name: /Grimsmo/ }));
    const card = await waitFor(() => {
      const element = canvasElement.querySelector(".maker-map-card");
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    expect(card).toHaveTextContent("Grimsmo");
    expect(card).toHaveTextContent("Stoney Creek, Canada");
    expect(card).toHaveTextContent("Pen, Slider");
  },
};

/** A maker with no products has no types line. */
export const PinCardWithoutProducts: Story = {
  args: {
    home: [fixture("confounded-machine")],
    makers: [fixture("confounded-machine")],
  },
  /**
   * Hovers the pin and checks the card has two lines.
   *
   * @param context - Story canvas.
   */
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.hover(
      await canvas.findByRole("link", { name: /Confounded Machine/ }),
    );
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll(".maker-map-card > *"),
      ).toHaveLength(2),
    );
  },
};

/**
 * Waits for the card and returns it.
 *
 * @param canvasElement - Story root.
 * @returns The card element.
 * @rejects When no card shows.
 */
async function findCard(canvasElement: HTMLElement) {
  return await waitFor(() => {
    const element = canvasElement.querySelector(".maker-map-card");
    expect(element).not.toBeNull();
    return element as HTMLElement;
  });
}

/** A card for a pin at the frame's side edge stays inside the frame. */
export const CardAtEdge: Story = {
  /**
   * Hovers Magnus Pens in New Zealand, at the right edge of the fitted view.
   *
   * @param context - Story canvas.
   * @rejects When the map has no frame.
   */
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.hover(await canvas.findByRole("link", { name: /Magnus/ }));
    const card = (await findCard(canvasElement)).getBoundingClientRect();
    const frame = canvasElement
      .querySelector(".maker-map-surface")
      ?.getBoundingClientRect();
    if (!frame) throw new Error("No map frame.");
    expect(card.left).toBeGreaterThanOrEqual(frame.left);
    expect(card.right).toBeLessThanOrEqual(frame.right);
  },
};

/** A clicked group's card doesn't come back when "Show all" brings the group back. */
export const GroupThenShowAll: Story = {
  /**
   * Clicks a group, then "Show all makers".
   *
   * @param context - Story canvas.
   * @rejects When the story renders no group.
   */
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [group] = await canvas.findAllByRole("button", { name: /makers:/ });
    if (!group) throw new Error("No group.");
    const name = group.getAttribute("aria-label") ?? "";
    await userEvent.click(group);
    await waitFor(() => expect(group.isConnected).toBe(false));
    await userEvent.click(
      canvas.getByRole("button", { name: "Show all makers" }),
    );
    await canvas.findByRole("button", { name });
    expect(canvasElement.querySelector(".maker-map-card")).toBeNull();
  },
};

/** Tabbing out of the map closes the focused pin's card. */
export const FocusLeavesMap: Story = {
  args: { home: [fixture("grimsmo")], makers: [fixture("grimsmo")] },
  /**
   * Focuses the pin, then the attribution link below the map.
   *
   * @param context - Story canvas.
   * @rejects When the attribution link is missing.
   */
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    (await canvas.findByRole("link", { name: /Grimsmo/ })).focus();
    await findCard(canvasElement);
    const attribution = canvasElement.querySelector<HTMLElement>(
      'a[href="https://www.openstreetmap.org/copyright"]',
    );
    if (!attribution) throw new Error("No attribution link.");
    attribution.focus();
    await waitFor(() =>
      expect(canvasElement.querySelector(".maker-map-card")).toBeNull(),
    );
  },
};

/** Esc closes a card opened by hover while focus is elsewhere on the page. */
export const EscapeClosesHoverCard: Story = {
  args: { home: [fixture("grimsmo")], makers: [fixture("grimsmo")] },
  /**
   * Hovers the pin with focus on the page, then presses Esc.
   *
   * @param context - Story canvas.
   */
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.hover(await canvas.findByRole("link", { name: /Grimsmo/ }));
    await findCard(canvasElement);
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(canvasElement.querySelector(".maker-map-card")).toBeNull(),
    );
  },
};

/** A hover card still closes when focus leaves the map during its hide delay. */
export const HoverEndsAsFocusLeaves: Story = {
  args: { home: [fixture("grimsmo")], makers: [fixture("grimsmo")] },
  /**
   * Hovers and focuses the pin, moves the pointer off, then focuses the link below the map.
   *
   * @param context - Story canvas.
   * @rejects When the attribution link is missing.
   */
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const pin = await canvas.findByRole("link", { name: /Grimsmo/ });
    await userEvent.hover(pin);
    pin.focus();
    await findCard(canvasElement);
    const attribution = canvasElement.querySelector<HTMLElement>(
      'a[href="https://www.openstreetmap.org/copyright"]',
    );
    if (!attribution) throw new Error("No attribution link.");
    await userEvent.unhover(pin);
    attribution.focus();
    await waitFor(() =>
      expect(canvasElement.querySelector(".maker-map-card")).toBeNull(),
    );
  },
};

/**
 * Switches the map from every maker to a search's match, as the page does
 * when a search commits, and back when it clears.
 *
 * @param props - Map properties.
 * @returns The map and a search toggle.
 */
function SearchHarness(props: MakerMapProps) {
  const [searching, toggle] = useReducer((on: boolean) => !on, false);
  const match = [fixture("magnus")];
  return (
    <>
      <button onClick={toggle} type="button">
        {searching ? "Clear search" : "Search Magnus"}
      </button>
      <MakerMap
        {...props}
        home={searching ? match : props.home}
        makers={searching ? match : props.makers}
      />
    </>
  );
}

/** A committed search fits its matches; the fit is a command, so it settles. */
export const SearchRefits: Story = {
  /**
   * Searches, checks the map settles once near New Zealand, then clears.
   *
   * @param context - Story canvas and args.
   */
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvasElement.querySelector(".maker-map-marker")).not.toBeNull(),
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Search Magnus" }),
    );
    await waitFor(() => expect(args.onViewSettled).toHaveBeenCalledTimes(1));
    const view = mocked(args.onViewSettled)?.mock.calls[0]?.[0];
    expect(view?.latitude).toBeCloseTo(-37.64, 0);
    expect(view?.zoom).toBe(8);
    await userEvent.click(canvas.getByRole("button", { name: "Clear search" }));
    await waitFor(() => expect(args.onViewSettled).toHaveBeenCalledTimes(2));
    expect(mocked(args.onViewSettled)?.mock.calls[1]?.[0]?.zoom).toBeLessThan(
      3,
    );
  },
  /**
   * Renders the map inside the search toggle.
   *
   * @param args - Map properties.
   * @returns The harness.
   */
  render: (args) => <SearchHarness {...args} />,
};
