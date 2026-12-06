import type {
  UserCollectionItem,
  UserCollectionSummary,
} from "@package/services";
import React from "react";
import { AppShell } from "@/components/app-shell";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { getCollectionAddContext } from "@/lib/catalog-api";
import { useCatalogCopy } from "@/lib/catalog-copy";

/** Fresh owner-scoped choices returned after an independently committed nib save. */
export type InlineNibCreated = {
  /** Persisted nib item, retained even if the pen is canceled. */
  collectionItemId: number;
  /** Actual destination, including a newly created collection. */
  collectionId: number;
  /** Refreshed authoritative collection and owned-item choices. */
  context: Awaited<ReturnType<typeof getCollectionAddContext>>;
};

/** Stable empty input for routes that have no installed-part choices. */
export const emptyOwnedNibItems: UserCollectionItem[] = [];
/** Owner choices and modal state shared by collection create and edit screens. */
type OwnedNibContext = {
  /** Latest collections from the route, used only to detect a new input snapshot. */
  sourceCollections: UserCollectionSummary[];
  /** Latest items from the route, used only to detect a new input snapshot. */
  sourceItems: UserCollectionItem[];
  /** Current choices, refreshed after an inline save. */
  collections: UserCollectionSummary[];
  /** Current owned choices, refreshed after an inline save. */
  ownedItems: UserCollectionItem[];
  /** Whether independent nib creation is open. */
  open: boolean;
  /** Last independently saved nib used by this pen draft. */
  createdItemId: number | null;
};
/** Semantic choice-refresh and modal events; reducers perform no requests. */
type OwnedNibEvent =
  | { /** Opens independent creation. */ type: "opened" }
  | { /** Dismisses without clearing the parent draft. */ type: "closed" }
  | {
      /** New route snapshot. */
      type: "propsReceived";
      /** Route collections. */
      collections: UserCollectionSummary[];
      /** Route items. */
      ownedItems: UserCollectionItem[];
    }
  | {
      /** Independently saved nib. */
      type: "created";
      /** Committed item and fresh choices. */
      result: InlineNibCreated;
    };

/** Keeps newly saved nibs available without resetting the parent's form-owned draft.
 * @param props - Current owner-authorized route choices.
 * @returns Current context and pure semantic dispatcher.
 */
export function useOwnedNibContext({
  collections,
  ownedItems,
}: {
  /** Owner collections. */
  collections: UserCollectionSummary[];
  /** Owner items. */
  ownedItems: UserCollectionItem[];
}) {
  const [state, dispatch] = React.useReducer(
    (current: OwnedNibContext, event: OwnedNibEvent): OwnedNibContext => {
      if (event.type === "opened") return { ...current, open: true };
      if (event.type === "closed") return { ...current, open: false };
      if (event.type === "created")
        return {
          ...current,
          ...event.result.context,
          createdItemId: event.result.collectionItemId,
          open: false,
        };
      return {
        ...current,
        collections: event.collections,
        ownedItems: event.ownedItems,
        sourceCollections: event.collections,
        sourceItems: event.ownedItems,
      };
    },
    {
      collections,
      ownedItems,
      sourceCollections: collections,
      sourceItems: ownedItems,
      open: false,
      createdItemId: null,
    },
  );
  if (
    state.sourceCollections !== collections ||
    state.sourceItems !== ownedItems
  )
    dispatch({ type: "propsReceived", collections, ownedItems });
  return [state, dispatch] as const;
}

/** Reuses the collection editor's content inside a modal without adding another application shell.
 * @param props - Normal route heading or embedded form content.
 * @returns One route shell or the same content in a modal-sized container.
 */
export function CollectionEditorShell({
  embedded,
  children,
  title,
}: {
  /** Whether a shared modal already owns the shell and heading. */
  embedded?: boolean;
  /** Existing editor fields. */
  children: React.ReactNode;
  /** Localized route heading. */
  title: string;
}) {
  const t = useCatalogCopy();
  if (embedded) return <>{children}</>;
  return (
    <AppShell
      breadcrumbItems={[
        { label: t("web.navigation.collections"), to: "/collections" },
      ]}
      title={title}
    >
      {children}
    </AppShell>
  );
}

/** Uses the shared focus/dismissal sheet as a centered desktop dialog and a mobile bottom sheet.
 * @param props - Controlled open state and the existing collection creation form.
 * @returns Accessible independent nib-creation overlay.
 */
export function InlineOwnedNibDialog({
  open,
  onOpenChange,
  children,
}: {
  /** Parent-owned modal state. */
  open: boolean;
  /** Reports dismissal without clearing the pen draft.
   * @param open - Requested modal state.
   */
  onOpenChange: (open: boolean) => void;
  /** Reused collection creation form. */
  children: React.ReactNode;
}) {
  const t = useCatalogCopy();
  return (
    <Sheet open={open} onOpenChange={onOpenChange} swipeDirection="down">
      <SheetContent
        side="bottom"
        className="max-h-[92dvh] overflow-y-auto sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:max-h-[90dvh] sm:w-[min(48rem,calc(100vw-3rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:border"
      >
        <SheetHeader>
          <SheetTitle>{t("web.fountainPen.addNib")}</SheetTitle>
        </SheetHeader>
        {children}
      </SheetContent>
    </Sheet>
  );
}
