"use client";

import { createContext, use, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ChevronDownIcon, HistoryIcon, Undo2Icon } from "lucide-react";
import { ORPCError } from "@orpc/client";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group";

import { layoutChangedData } from "@repo/contract/error-data";
import type { Audience, Layout, LayoutOp, LayoutTarget } from "@repo/contract/layout/layout-schema";
import { audienceSchema } from "@repo/contract/layout/layout-schema";
import type { OptionsParser } from "@repo/contract/layout/resolve-layout";
import { SLOTS } from "@repo/contract/plugin/slots";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/client";

import type { DraftAction, LayoutDraft } from "./draft";
import { draftReducer, previewLayout } from "./draft";
import { claimEditMode, releaseEditMode, useEditModeHolder } from "./edit-mode-store";
import { LayoutHistorySheet } from "./layout-history-sheet";
import { useIsDesktop } from "./shell-aside-store";

/** A page's stored layout, as the page prefetched it (record pages name their object by the URL's slug). */
export const useSurfaceLayout = (target: LayoutTarget): Layout =>
  useSuspenseQuery(orpc.layouts.get.queryOptions({ input: target })).data.layout;

export interface LayoutEditor {
  /** Announced to screen readers: what the last change did. */
  announcement: string;
  /** Save was refused: someone saved the layer meanwhile (the draft stays, on the new layer). */
  conflict: boolean;
  dispatch: (action: DraftAction) => void;
  draft: LayoutDraft | null;
  /** Another layout is in edit mode (the sidebar's or the page's): this one can't start meanwhile. */
  editingElsewhere: boolean;
  /** What the page shows: the draft's preview while editing, else the stored layout. */
  layout: Layout;
  /** Leaves edit mode, asking first when there are changes to lose. */
  leave: () => void;
  /** Why the draft can't be previewed (its ops no longer apply to the stored layout). */
  previewError: string | null;
  /** Resets a whole layer at once (the toolbar's Reset menu, the Customized chip). */
  reset: (audience: Audience) => void;
  resetting: boolean;
  save: () => void;
  saving: boolean;
  stored: Layout;
  target: LayoutTarget;
  /** The window is wide enough to edit (md); below it, edit mode only offers Cancel. */
  wide: boolean;
}

const LayoutEditorContext = createContext<LayoutEditor | null>(null);

/** The editor of the page's layout, for the Slot, the toolbar and the buttons inside the provider. */
export const useLayoutEditorContext = (): LayoutEditor => {
  const editor = use(LayoutEditorContext);
  if (!editor) {
    throw new Error("Layout controls render only inside a LayoutEditorProvider.");
  }
  return editor;
};

export const LayoutEditorProvider = ({
  children,
  editor,
}: {
  children: ReactNode;
  editor: LayoutEditor;
}) => <LayoutEditorContext value={editor}>{children}</LayoutEditorContext>;

const titleIn = (layout: Layout, id: string) =>
  layout.contributions.find((contribution) => contribution.id === id)?.title ?? id;

/** What a change did, in a few words, read from the preview it made. */
const announcementOf = (op: LayoutOp, layout: Layout): string => {
  if (op.op === "reset") {
    return op.id === undefined ? "Layout reset" : `${titleIn(layout, op.id)} reset`;
  }
  const title = titleIn(layout, op.id);
  switch (op.op) {
    case "configure": {
      return `${title} configured`;
    }
    case "hide": {
      return `${title} hidden`;
    }
    case "move":
    case "show": {
      const slot = layout.slots.find((candidate) =>
        candidate.sections.some((section) => section.id === op.id),
      );
      const index = slot?.sections.findIndex((section) => section.id === op.id) ?? -1;
      if (
        op.op === "show" &&
        op.slot === undefined &&
        op.before === undefined &&
        op.after === undefined
      ) {
        return `${title} shown`;
      }
      return slot && index !== -1
        ? `${title} moved to position ${index + 1} of ${slot.sections.length} in ${SLOTS[slot.slot].title}`
        : `${title} moved`;
    }
    default: {
      return op satisfies never;
    }
  }
};

/** The CONFLICT of a save over a layer someone saved meanwhile (`layoutChangedData`). */
const isLayoutChanged = (error: Error | null) =>
  error instanceof ORPCError && layoutChangedData.safeParse(error.data).success;

/**
 * A page's layout and its edit mode: the stored layout (`layouts.get`, read by the target the
 * page prefetched), the draft, its preview through the contract's own resolver, and saving it.
 * A save's answer goes into the cache (mutation-effects.ts), so the page goes from the preview
 * straight to the saved layout. `parseOptions` reads sections' options (`panelOptionsParser`).
 * One layout is in edit mode at a time (`edit-mode-store.ts`): starting claims it, and stopping or
 * unmounting gives it back.
 */
export const useLayoutEditor = (
  target: LayoutTarget,
  parseOptions: OptionsParser,
): LayoutEditor => {
  const stored = useSurfaceLayout(target);
  const [draft, setDraft] = useState<LayoutDraft | null>(null);
  // The draft as of the last action, which the next one reduces: several actions in one event
  // (an op, then closing its sheet; a hide for each side-panel section) each build on the one
  // before, where the render's `draft` would have each start over.
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const [announcement, setAnnouncement] = useState("");
  const wide = useIsDesktop();
  const editorId = useId();
  const holder = useEditModeHolder();
  const editing = draft !== null;
  useEffect(() => {
    if (!editing) {
      return;
    }
    return () => releaseEditMode(editorId);
  }, [editing, editorId]);

  const preview = draft === null ? null : previewLayout(stored, draft, parseOptions);
  const layout = preview?.ok ? preview.layout : stored;

  const dispatch = (action: DraftAction) => {
    if (action.type === "start" && !claimEditMode(editorId)) {
      return;
    }
    const next = draftReducer(draftRef.current, action);
    draftRef.current = next;
    setDraft(next);
    if (action.type === "op" && next) {
      const shown = previewLayout(stored, next, parseOptions);
      setAnnouncement(announcementOf(action.op, shown.ok ? shown.layout : stored));
    }
  };

  // The toolbar goes with edit mode: the Customize button takes focus back (`CustomizeButton`).
  const stop = () => setDraft(null);

  const saving = useMutation(
    orpc.layouts.update.mutationOptions({
      // A conflict keeps the draft and says so in the toolbar; its effects read the layout again.
      meta: { errorToast: false },
      onError: (error) => {
        if (!isLayoutChanged(error)) {
          showError(error);
        }
      },
      onSuccess: stop,
    }),
  );
  const resetting = useMutation(orpc.layouts.update.mutationOptions());

  const leave = () => {
    if (!draft || draft.ops.length === 0) {
      stop();
      return;
    }
    alertDialog.open("Discard your changes?", {
      action: { label: "Discard", onClick: stop, variant: "destructive" },
      cancel: { label: "Keep editing" },
      description:
        "The changes you made to this page since you started customizing it aren't saved.",
    });
  };

  return {
    announcement,
    conflict: isLayoutChanged(saving.error),
    dispatch,
    draft,
    editingElsewhere: holder !== null && holder !== editorId,
    layout,
    leave,
    previewError: preview && !preview.ok ? preview.error : null,
    reset: (audience) =>
      resetting.mutate({
        ...target,
        audience,
        ops: [{ op: "reset" }],
        revision: stored.layers[audience].revision,
      }),
    resetting: resetting.isPending,
    save: () => {
      if (draft && draft.ops.length > 0) {
        saving.mutate({
          ...target,
          audience: draft.audience,
          ops: draft.ops,
          revision: stored.layers[draft.audience].revision,
        });
      }
    },
    saving: saving.isPending,
    stored,
    target,
    wide,
  };
};

/** How the toolbar names the page it customizes. */
const pageNameOf = (layout: Layout) => {
  switch (layout.surface) {
    case "home": {
      return "home page";
    }
    case "record": {
      return `${layout.object?.labelPlural ?? "the"} record page`;
    }
    case "shell": {
      return "sidebar";
    }
    default: {
      return layout.surface satisfies never;
    }
  }
};

/**
 * Escape leaves edit mode, unless a dialog, sheet or menu of it has the key, or the side panel
 * does (`ShellAside`: a conversation beside the page isn't part of what is being customized).
 */
const useEscapeToLeave = (editing: boolean, leave: () => void) => {
  const onEscape = useEffectEvent(leave);
  useEffect(() => {
    if (!editing) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !target?.closest(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-side-panel]',
        )
      ) {
        onEscape();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editing]);
};

const AudienceToggle = ({
  draft,
  dispatch,
}: Pick<LayoutEditor, "dispatch"> & { draft: LayoutDraft }) => (
  <ToggleGroup
    variant="outline"
    size="sm"
    spacing={0}
    aria-label="Apply to"
    value={[draft.audience]}
    onValueChange={(values) => {
      const audience = audienceSchema.safeParse(values[0]);
      if (audience.success) {
        dispatch({ audience: audience.data, type: "audience" });
      }
    }}
  >
    <ToggleGroupItem value="me">Just me</ToggleGroupItem>
    <ToggleGroupItem value="everyone">Everyone</ToggleGroupItem>
  </ToggleGroup>
);

const ResetMenu = () => {
  const { reset, resetting, stored } = useLayoutEditorContext();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="sm" disabled={resetting} />}>
        Reset
        <ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem disabled={!stored.layers.me.customized} onClick={() => reset("me")}>
          Reset mine
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!stored.layers.everyone.customized}
          onClick={() => reset("everyone")}
        >
          Reset for everyone
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/** What the toolbar says besides its controls: a conflict, a draft that no longer applies, the layer below. */
const ToolbarNotice = ({ draft }: { draft: LayoutDraft }) => {
  const { conflict, previewError, reset, stored } = useLayoutEditorContext();
  if (conflict) {
    return (
      <output className="block text-sm text-amber-700 dark:text-amber-400">
        This layout changed meanwhile: check it and save again.
      </output>
    );
  }
  if (previewError) {
    return <output className="block text-sm text-destructive">{previewError}</output>;
  }
  if (draft.audience === "everyone" && stored.layers.me.customized) {
    return (
      <p className="text-sm text-muted-foreground">
        Your own changes to this page still apply to you ·{" "}
        <Button variant="link" size="sm" className="h-auto p-0" onClick={() => reset("me")}>
          Reset mine
        </Button>
      </p>
    );
  }
  return null;
};

/**
 * Edit mode's toolbar, sticky under the page header: who the changes apply to, Undo, History,
 * Reset, Cancel and Save, and a live region announcing each change. Escape leaves (asking first
 * when there are changes). Below `md` it only offers Cancel.
 */
export const LayoutEditorToolbar = () => {
  const editor = useLayoutEditorContext();
  const { announcement, dispatch, draft, layout, leave, save, saving, stored, target, wide } =
    editor;
  const [history, setHistory] = useState(false);
  useEscapeToLeave(draft !== null, leave);
  if (!draft) {
    return null;
  }
  return (
    <div
      role="toolbar"
      aria-label={`Customize ${pageNameOf(layout)}`}
      className="sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b bg-background/95 px-4 py-2 backdrop-blur"
    >
      {wide ? (
        <>
          <span className="text-sm font-medium">Apply to</span>
          <AudienceToggle draft={draft} dispatch={dispatch} />
          <Button
            variant="ghost"
            size="sm"
            disabled={draft.ops.length === 0}
            onClick={() => dispatch({ type: "undo" })}
          >
            <Undo2Icon />
            Undo
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setHistory(true)}>
            <HistoryIcon />
            History
          </Button>
          <ResetMenu />
          <ToolbarNotice draft={draft} />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Customize on a wider screen</p>
      )}
      <div className="ml-auto flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={leave}>
          Cancel
        </Button>
        {wide ? (
          <Button size="sm" disabled={draft.ops.length === 0} loading={saving} onClick={save}>
            Save
          </Button>
        ) : null}
      </div>
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>
      {history ? (
        <LayoutHistorySheet
          audience={draft.audience}
          stored={stored}
          target={target}
          onClose={() => setHistory(false)}
        />
      ) : null}
    </div>
  );
};
