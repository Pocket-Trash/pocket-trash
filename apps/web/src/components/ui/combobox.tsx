import {
  faCheck,
  faChevronDown,
  faXmark,
} from "@awesome.me/kit-64c2f1f813/icons/classic/light";
import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import React from "react";
import { cn } from "@/lib/utils";

/** Explicit catalog-popup disclosure and completed selection intent. */
type ComboboxPopupEvent =
  | {
      /** Changes popup disclosure. */
      type: "popupChanged";
      /** Requested disclosure state. */
      open: boolean;
    }
  | {
      /** Successful selection closes the popup. */
      type: "selected";
    };
/**
 * Preserves catalog combobox disclosure and forced closing after selection.
 * @param _open - Prior disclosure state.
 * @param event - Current popup or selection intent.
 * @returns Requested popup disclosure.
 */
function comboboxPopupReducer(_open: boolean, event: ComboboxPopupEvent) {
  return event.type === "popupChanged" && event.open;
}

/**
 * Selectable catalog option displayed by a combobox.
 */
export type ComboboxOption = {
  /**
   * Stable option identifier.
   */
  id: number | string;
  /**
   * Display label for the option.
   */
  name: string;
  /** Optional popup group identifier. */
  group?: string;
  /** Optional selection-pill label when it differs from the option label. */
  selectionName?: string;
  /** Accessible warning shown after the option label. */
  warning?: string;
};

/** One labeled group of catalog combobox options. */
type ComboboxOptionGroup = {
  /** Stable group identifier. */
  id: string;
  /** Options in the group. */
  items?: ComboboxOption[];
  /** Visible and accessible group label. */
  label: string;
};

/**
 * Builds the complete accessible label for a selection-removal control.
 *
 * @param name - Display name of the selected option.
 * @returns The complete accessible label.
 */
type RemoveLabelBuilder = (name: string) => string;

/**
 * Renders a single-select catalog combobox with an optional removable selection pill.
 *
 * @param props - Catalog combobox properties.
 * @param props.ariaLabel - Accessible label for the combobox input and trigger.
 * @param props.disabled - Whether input, selection, and removal controls are disabled.
 * @param props.items - Options available for selection.
 * @param props.onValueChange - Callback invoked with the selection, or `null` when cleared.
 * @param props.portalContainer - Native modal that owns the popup when supplied.
 * @param props.placeholder - Text shown in the empty search input and when no options match.
 * @param props.removeLabel - Prefix combined with the selected option name for the optional removal control.
 * @param props.showSelectedPill - Whether to allow a selection pill when `removeLabel` is truthy, `value` is non-null, and `value.id` is not `"default"`.
 * @param props.value - Currently selected option, or `null` when none is selected.
 * @returns The rendered catalog combobox UI.
 */
export function CatalogCombobox({
  ariaLabel,
  disabled = false,
  items,
  onValueChange,
  placeholder,
  portalContainer,
  removeLabel,
  showSelectedPill = false,
  value,
}: {
  /**
   * Accessible label for the combobox input and trigger.
   */
  ariaLabel: string;
  /** Whether input, selection, and removal controls are disabled. */
  disabled?: boolean;
  /**
   * Options available for selection.
   */
  items: ComboboxOption[];
  /**
   * Reports selection changes.
   *
   * @param value - Next selection, or `null` when cleared.
   * @param eventDetails - Cancellable primitive event, when selection comes from the popup.
   */
  onValueChange: (
    value: ComboboxOption | null,
    eventDetails?: ComboboxPrimitive.Root.ChangeEventDetails,
  ) => void;
  /**
   * Text shown in the empty search input and when no options match.
   */
  placeholder: string;
  /** Native modal that owns this popup, when it must remain in the top layer. */
  portalContainer?: React.RefObject<HTMLElement | null>;
  /**
   * Prefix combined with the selected option name for the optional removal
   * control.
   */
  removeLabel?: string;
  /**
   * Whether to allow a selection pill when `removeLabel` is truthy, `value` is
   * non-null, and `value.id` is not `"default"`.
   *
   * @default false
   */
  showSelectedPill?: boolean;
  /**
   * Current controlled selection, or `null` when none is selected.
   */
  value: ComboboxOption | null;
}) {
  const [open, dispatch] = React.useReducer(comboboxPopupReducer, false);

  return (
    <div className="grid gap-2">
      <ComboboxPrimitive.Root
        disabled={disabled}
        isItemEqualToValue={(item, selected) => item.id === selected.id}
        itemToStringLabel={(item) => item.name}
        items={items}
        onOpenChange={(open) => dispatch({ type: "popupChanged", open })}
        onValueChange={(nextValue, eventDetails) => {
          onValueChange(nextValue, eventDetails);
          if (!eventDetails?.isCanceled) dispatch({ type: "selected" });
        }}
        open={open}
        value={value}
      >
        <ComboboxControl ariaLabel={ariaLabel} placeholder={placeholder} />
        <ComboboxOptions
          ariaLabel={ariaLabel}
          portalContainer={portalContainer}
          placeholder={placeholder}
        />
      </ComboboxPrimitive.Root>
      {showSelectedPill && removeLabel && value && value.id !== "default" ? (
        <SelectionPill
          className="bg-secondary text-secondary-foreground"
          disabled={disabled}
          onRemove={() => onValueChange(null)}
          removeLabel={removeLabel}
          value={value}
        />
      ) : null}
    </div>
  );
}

/**
 * Renders a multi-select catalog combobox with removable selection pills.
 *
 * @param props - Catalog multi combobox properties.
 * @param props.ariaLabel - Accessible label for the combobox input and trigger.
 * @param props.disabled - Whether the combobox input and selection controls are disabled; removal pills remain interactive unless `removeDisabled` is set.
 * @param props.emptyLabel - Message shown when no options match; defaults to `placeholder`.
 * @param props.filter - `null` to disable built-in filtering.
 * @param props.inputValue - Controlled combobox search text.
 * @param props.items - Options available for selection.
 * @param props.onInputValueChange - Callback invoked when the search text changes.
 * @param props.onValueChange - Callback invoked with the selected options, or an empty array when none are selected.
 * @param props.placeholder - Text shown in the empty search input and used as the fallback message when no options match.
 * @param props.portalContainer - Native modal that owns the popup when supplied.
 * @param props.removeDisabled - Whether selected options cannot be removed.
 * @param props.removeLabel - String prefix combined with the selected option name, or a builder returning the complete accessible label.
 * @param props.value - Currently selected options; an empty array means none are selected.
 * @returns The rendered catalog multi combobox UI.
 */
export function CatalogMultiCombobox({
  ariaLabel,
  disabled = false,
  emptyLabel,
  filter,
  inputValue,
  items,
  groups,
  onInputValueChange,
  onValueChange,
  placeholder,
  portalContainer,
  removeDisabled = false,
  removeLabel,
  renderSelectionDetails,
  value,
}: {
  /**
   * Accessible label for the combobox input and trigger.
   */
  ariaLabel: string;
  /**
   * Whether the combobox input and selection controls are disabled. Removal
   * pills remain interactive unless `removeDisabled` is set.
   */
  disabled?: boolean;
  /**
   * Message shown when no combobox options match. Defaults to `placeholder`.
   */
  emptyLabel?: string;
  /**
   * Disables built-in filtering when set to `null`.
   */
  filter?: null;
  /**
   * Controlled combobox search text.
   */
  inputValue?: string;
  /**
   * Options available for selection.
   */
  items: ComboboxOption[];
  /** Optional ordered groups for the popup. */
  groups?: ComboboxOptionGroup[];
  /**
   * Reports controlled combobox search-text changes.
   *
   * @param value - Next search text.
   */
  onInputValueChange?: (value: string) => void;
  /**
   * Reports selection changes.
   *
   * @param value - Next selected options, or an empty array when cleared.
   */
  onValueChange: (value: ComboboxOption[]) => void;
  /**
   * Text shown in the empty search input and used as the fallback message when
   * no options match.
   */
  placeholder: string;
  /** Native modal that owns this popup, when supplied. */
  portalContainer?: React.RefObject<HTMLElement | null>;
  /**
   * Whether selected options cannot be removed.
   */
  removeDisabled?: boolean;
  /**
   * String prefix combined with the selected option name, or a builder returning
   * the complete accessible label.
   */
  removeLabel: string | RemoveLabelBuilder;
  /**
   * Adds contextual content beside one selected identity.
   * @param selected - Current selected option.
   * @returns Additional selected-option context.
   */
  renderSelectionDetails?: (selected: ComboboxOption) => React.ReactNode;
  /** Current controlled selection. An empty array means no options are selected. */
  value: ComboboxOption[];
}) {
  const [open, dispatch] = React.useReducer(comboboxPopupReducer, false);

  return (
    <div className="grid gap-2">
      <ComboboxPrimitive.Root
        disabled={disabled}
        filter={filter}
        inputValue={inputValue}
        isItemEqualToValue={(item, selected) => item.id === selected.id}
        itemToStringLabel={(item) => item.name}
        items={
          groups
            ? groups.map((group) => ({
                ...group,
                items: items.filter((item) => item.group === group.id),
              }))
            : items
        }
        multiple
        onInputValueChange={onInputValueChange}
        onOpenChange={(open) => dispatch({ type: "popupChanged", open })}
        onValueChange={(nextValue) => {
          onValueChange(nextValue);
          dispatch({ type: "selected" });
        }}
        open={open}
        value={value}
      >
        <ComboboxControl ariaLabel={ariaLabel} placeholder={placeholder} />
        {groups ? (
          <ComboboxGroupedOptions
            ariaLabel={ariaLabel}
            portalContainer={portalContainer}
            emptyLabel={emptyLabel ?? placeholder}
            placeholder={placeholder}
          />
        ) : (
          <ComboboxOptions
            ariaLabel={ariaLabel}
            portalContainer={portalContainer}
            emptyLabel={emptyLabel ?? placeholder}
            placeholder={placeholder}
          />
        )}
      </ComboboxPrimitive.Root>
      {value.length ? (
        <div className="flex flex-wrap gap-1.5">
          {value.map((selected) => (
            <div
              className={renderSelectionDetails ? "grid gap-1" : "contents"}
              key={selected.id}
            >
              <SelectionPill
                className="bg-secondary text-secondary-foreground"
                disabled={removeDisabled}
                onRemove={() =>
                  onValueChange(value.filter(({ id }) => id !== selected.id))
                }
                removeLabel={removeLabel}
                value={selected}
              />
              {renderSelectionDetails?.(selected)}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Renders the catalog combobox input and disclosure control.
 *
 * @param props - Combobox control properties.
 * @param props.ariaLabel - Accessible label for the combobox input and trigger.
 * @param props.placeholder - Prompt shown when the search input is empty.
 * @returns The rendered combobox control UI.
 */
function ComboboxControl({
  ariaLabel,
  placeholder,
}: {
  /**
   * Accessible label for the combobox input and trigger.
   */
  ariaLabel: string;
  /**
   * Prompt shown when the search input is empty.
   */
  placeholder: string;
}) {
  return (
    <div className="relative">
      <ComboboxPrimitive.Input
        aria-label={ariaLabel}
        className="h-9 w-full rounded-md border border-input bg-background px-3 pr-9 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
        placeholder={placeholder}
      />
      <ComboboxPrimitive.Trigger
        aria-label={ariaLabel}
        className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-muted-foreground"
      >
        <FontAwesomeIcon
          aria-hidden="true"
          className="size-4"
          icon={faChevronDown}
        />
      </ComboboxPrimitive.Trigger>
    </div>
  );
}

/**
 * Renders the portal-hosted catalog combobox option list.
 *
 * @param props.ariaLabel - Accessible name of the list.
 * @param props - Combobox options properties.
 * @param props.portalContainer - Native modal that owns the popup when supplied.
 * @param props.placeholder - Fallback message shown when no options match and `emptyLabel` is omitted.
 * @param props.emptyLabel - Message shown when no combobox options match.
 * @returns The rendered combobox options UI.
 */
function ComboboxOptions({
  portalContainer,
  ariaLabel,
  placeholder,
  emptyLabel = placeholder,
}: {
  /** Native modal that owns this popup, when provided. */
  portalContainer?: React.RefObject<HTMLElement | null>;
  /** Accessible name shared with the controlling input. */
  ariaLabel: string;
  /**
   * Message shown when no combobox options match.
   */
  emptyLabel?: string;
  /**
   * Fallback message shown when no options match and `emptyLabel` is omitted.
   */
  placeholder: string;
}) {
  return (
    <ComboboxPrimitive.Portal container={portalContainer}>
      <ComboboxPrimitive.Positioner className="z-50" sideOffset={4}>
        <ComboboxPrimitive.Popup className="max-h-72 min-w-[var(--anchor-width)] max-w-[calc(100vw-2rem)] overflow-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md">
          <ComboboxPrimitive.Empty className="px-3 py-2 text-sm text-muted-foreground">
            {emptyLabel}
          </ComboboxPrimitive.Empty>
          <ComboboxPrimitive.List aria-label={ariaLabel}>
            {(item: ComboboxOption) => (
              <ComboboxPrimitive.Item
                className="flex cursor-default items-center justify-between rounded-sm px-3 py-2 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                key={item.id}
                value={item}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {item.warning ? (
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full bg-destructive"
                    />
                  ) : null}
                  <span>{item.name}</span>
                  {item.warning ? (
                    <span className="text-xs">{item.warning}</span>
                  ) : null}
                </span>
                <ComboboxPrimitive.ItemIndicator>
                  <FontAwesomeIcon
                    aria-hidden="true"
                    className="size-4"
                    icon={faCheck}
                  />
                </ComboboxPrimitive.ItemIndicator>
              </ComboboxPrimitive.Item>
            )}
          </ComboboxPrimitive.List>
        </ComboboxPrimitive.Popup>
      </ComboboxPrimitive.Positioner>
    </ComboboxPrimitive.Portal>
  );
}

/**
 * Renders an accessible, grouped catalog option list.
 *
 * @param props.ariaLabel - Accessible name of the list.
 * @param props - Grouped option-list properties.
 * @param props.portalContainer - Native modal that owns the popup when supplied.
 * @param props.emptyLabel - Message shown when no option matches.
 * @param props.placeholder - Fallback empty-state message.
 * @returns The grouped popup option list.
 */
function ComboboxGroupedOptions({
  ariaLabel,
  portalContainer,
  placeholder,
  emptyLabel = placeholder,
}: {
  /** Accessible name shared with the controlling input. */
  ariaLabel: string;
  /** Native modal that owns this popup, when supplied. */
  portalContainer?: React.RefObject<HTMLElement | null>;
  /** Message shown when no option matches. */
  emptyLabel?: string;
  /** Fallback empty-state message. */
  placeholder: string;
}) {
  return (
    <ComboboxPrimitive.Portal container={portalContainer}>
      <ComboboxPrimitive.Positioner className="z-50" sideOffset={4}>
        <ComboboxPrimitive.Popup className="max-h-72 min-w-[var(--anchor-width)] max-w-[calc(100vw-2rem)] overflow-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md">
          <ComboboxPrimitive.Empty className="px-3 py-2 text-sm text-muted-foreground">
            {emptyLabel}
          </ComboboxPrimitive.Empty>
          <ComboboxPrimitive.List aria-label={ariaLabel}>
            {(group: ComboboxOptionGroup) => (
              <ComboboxPrimitive.Group
                className="border-b border-border pb-1 last:border-b-0 last:pb-0"
                items={group.items}
                key={group.id}
              >
                <ComboboxPrimitive.GroupLabel className="px-3 py-2 text-xs font-medium text-muted-foreground">
                  {group.label}
                </ComboboxPrimitive.GroupLabel>
                <ComboboxPrimitive.Collection>
                  {(item: ComboboxOption) => (
                    <ComboboxPrimitive.Item
                      className="flex cursor-default items-center justify-between rounded-sm px-3 py-2 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                      key={item.id}
                      value={item}
                    >
                      <span>{item.name}</span>
                      <ComboboxPrimitive.ItemIndicator>
                        <FontAwesomeIcon
                          aria-hidden="true"
                          className="size-4"
                          icon={faCheck}
                        />
                      </ComboboxPrimitive.ItemIndicator>
                    </ComboboxPrimitive.Item>
                  )}
                </ComboboxPrimitive.Collection>
              </ComboboxPrimitive.Group>
            )}
          </ComboboxPrimitive.List>
        </ComboboxPrimitive.Popup>
      </ComboboxPrimitive.Positioner>
    </ComboboxPrimitive.Portal>
  );
}

/**
 * Renders one selected combobox option with a removal control.
 *
 * @param props - Selection pill properties.
 * @param props.className - Additional CSS classes.
 * @param props.disabled - Whether interaction is disabled.
 * @param props.onRemove - Callback invoked to remove the option.
 * @param props.removeLabel - String prefix combined with the selected option name, or a builder returning the complete accessible label.
 * @param props.value - Selected option represented by the pill.
 * @returns The rendered selection pill UI.
 */
function SelectionPill({
  className,
  disabled = false,
  onRemove,
  removeLabel,
  value,
}: {
  /**
   * Additional CSS classes.
   */
  className: string;
  /**
   * Whether interaction is disabled.
   */
  disabled?: boolean;
  /**
   * Removes the selected option.
   */
  onRemove: () => void;
  /**
   * String prefix combined with the selected option name, or a builder returning
   * the complete accessible label.
   */
  removeLabel: string | RemoveLabelBuilder;
  /**
   * Current controlled selection.
   */
  value: ComboboxOption;
}) {
  return (
    <span
      className={`inline-flex w-fit items-center gap-1 rounded-full py-1 pr-1 pl-2.5 text-xs ${className}`}
    >
      {value.selectionName ?? value.name}
      <button
        aria-label={
          typeof removeLabel === "function"
            ? removeLabel(value.selectionName ?? value.name)
            : `${removeLabel}: ${value.selectionName ?? value.name}`
        }
        className="rounded-full p-0.5 outline-none hover:bg-background/60 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
        disabled={disabled}
        onClick={onRemove}
        type="button"
      >
        <FontAwesomeIcon aria-hidden="true" className="size-3" icon={faXmark} />
      </button>
    </span>
  );
}

/**
 * Exposes the root that coordinates composed combobox controls and options.
 */
const Combobox = ComboboxPrimitive.Root;

/**
 * Renders a combobox input with its disclosure control.
 *
 * @param props - Combobox input properties.
 * @param props.className - Additional CSS classes.
 * @returns The rendered combobox input UI.
 */
function ComboboxInput({ className, ...props }: ComboboxPrimitive.Input.Props) {
  return (
    <div className="relative">
      <ComboboxPrimitive.Input
        className={cn(
          "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 pr-10 text-base shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
          className,
        )}
        {...props}
      />
      <ComboboxPrimitive.Trigger
        aria-label={props["aria-label"] ?? props.placeholder}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground outline-none"
      >
        <FontAwesomeIcon
          aria-hidden="true"
          className="size-4"
          icon={faChevronDown}
        />
      </ComboboxPrimitive.Trigger>
    </div>
  );
}

/**
 * Renders the positioned combobox popup.
 *
 * @param props - Combobox content properties.
 * @param props.className - Additional CSS classes.
 * @returns The rendered combobox content UI.
 */
function ComboboxContent({
  className,
  ...props
}: ComboboxPrimitive.Popup.Props) {
  return (
    <ComboboxPrimitive.Portal>
      <ComboboxPrimitive.Positioner className="z-50" sideOffset={4}>
        <ComboboxPrimitive.Popup
          className={cn(
            "max-h-72 w-(--anchor-width) overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-md",
            className,
          )}
          {...props}
        />
      </ComboboxPrimitive.Positioner>
    </ComboboxPrimitive.Portal>
  );
}

/**
 * Renders the scrollable combobox option list.
 *
 * @param props - Combobox list properties.
 * @param props.className - Additional CSS classes.
 * @returns The rendered combobox list UI.
 */
function ComboboxList({ className, ...props }: ComboboxPrimitive.List.Props) {
  return (
    <ComboboxPrimitive.List
      className={cn("max-h-72 overflow-y-auto p-1", className)}
      {...props}
    />
  );
}

/**
 * Renders one selectable combobox option and its selected indicator.
 *
 * @param props - Combobox item properties.
 * @param props.children - Nested content.
 * @param props.className - Additional CSS classes.
 * @returns The rendered combobox item UI.
 */
function ComboboxItem({
  children,
  className,
  ...props
}: ComboboxPrimitive.Item.Props) {
  return (
    <ComboboxPrimitive.Item
      className={cn(
        "relative flex cursor-default items-center rounded-sm py-1.5 pr-8 pl-2 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground",
        className,
      )}
      {...props}
    >
      {children}
      <ComboboxPrimitive.ItemIndicator className="absolute right-2">
        <FontAwesomeIcon aria-hidden="true" className="size-4" icon={faCheck} />
      </ComboboxPrimitive.ItemIndicator>
    </ComboboxPrimitive.Item>
  );
}

/**
 * Renders the combobox empty-state message.
 *
 * @param props - Combobox empty properties.
 * @param props.className - Additional CSS classes.
 * @returns The rendered combobox empty UI.
 */
function ComboboxEmpty({ className, ...props }: ComboboxPrimitive.Empty.Props) {
  return (
    <ComboboxPrimitive.Empty
      className={cn(
        "px-3 py-6 text-center text-sm text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
};
