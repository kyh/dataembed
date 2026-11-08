"use client";

import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useReducer,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { ChevronDownIcon, Undo2Icon, UsersIcon } from "lucide-react";
import { useMutation, useMutationState, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";

import type { ActivityEntry } from "@repo/contract/activity/activity-schema";
import type { Audience } from "@repo/contract/layer/layer-schema";
import type { Layout, LayoutOp, LayoutTarget } from "@repo/contract/layout/layout-schema";
import { updateLayoutInput } from "@repo/contract/layout/layout-schema";
import type { OptionsParser } from "@repo/contract/layout/resolve-layout";
import { SLOTS } from "@repo/contract/plugin/slots";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import type { EditMode, EditModeAction } from "./draft";
import { editModeReducer, previewLayout, titleIn } from "./draft";
import { claimEditMode, releaseEditMode, useEditModeHolder } from "./edit-mode-store";
import type { MoveFocus } from "./move-focus";
import { createMoveFocus } from "./move-focus";
import { useIsDesktop } from "./shell-aside-store";

/** A page's stored layout, as the page prefetched it (record pages name their object by the URL's slug). */
export const useSurfaceLayout = (target: LayoutTarget): Layout => {
  const workspace = useWorkspaceSlug();
  return useSuspenseQuery(orpc.layouts.get.queryOptions({ input: { ...target, workspace } })).data
    .layout;
};

export interface LayoutEditor {
  /** Announced to screen readers: what the last change did. */
  announcement: string;
  /** In edit mode, a change (`op`) is saved to the viewer's own layer at once. */
  dispatch: (action: EditModeAction) => void;
  /** Edit mode; null while not editing. */
  editing: EditMode | null;
  /**
   * Another layout is in edit mode (the sidebar's or the page's): this one can't start meanwhile,
   * and edit mode it is already in waits for that one to finish, offering only Done.
   */
  editingElsewhere: boolean;
  /** What the page shows: the stored layout with the viewer's changes on their way applied. */
  layout: Layout;
  /** Leaves edit mode: its changes are saved already. */
  leave: () => void;
  moveFocus: MoveFocus;
  /** Why the changes on their way can't be shown (they no longer apply to the stored layout). */
  previewError: string | null;
  /**
   * Resets a whole layer (the toolbar's Reset menu, the Customized chip), or one section of
   * everyone's (its frame's menu). Its toast offers the undo.
   */
  reset: (audience: Audience, sectionId?: string) => void;
  /**
   * Makes the viewer's own changes to the page, or to one section, everyone's (owners and admins).
   * Its toast offers the undo.
   */
  saveForEveryone: (sectionId?: string) => void;
  /** A change for everyone is on its way. */
  sharing: boolean;
  stored: Layout;
  target: LayoutTarget;
  /** The window is wide enough to edit (md); below it, edit mode only offers Done. */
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

/** What a change did, in a few words, read from the preview it made. */
const announcementOf = (op: LayoutOp, layout: Layout): string => {
  if (op.op === "reset") {
    return op.id === undefined ? "Layout reset" : `${titleIn(layout)(op.id)} reset`;
  }
  const title = titleIn(layout)(op.id);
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

interface EditorState {
  announcement: string;
  editing: EditMode | null;
}

/** Edit mode after `action`, and what it did when it is a change, read from the layout it makes. */
const editorReducer = (
  state: EditorState,
  {
    action,
    parseOptions,
    shown,
  }: { action: EditModeAction; parseOptions: OptionsParser; shown: Layout },
): EditorState => {
  const editing = editModeReducer(state.editing, action);
  if (action.type !== "op" || !editing) {
    return { ...state, editing };
  }
  const next = previewLayout(shown, [action.op], parseOptions);
  return { announcement: announcementOf(action.op, next.ok ? next.layout : shown), editing };
};

/** Whether a layout write's input is of `target`'s page. */
const isOf = (target: LayoutTarget, input: LayoutTarget) =>
  input.surface === target.surface && input.object === target.object;

/**
 * A page's layout and its edit mode: the stored layout (`layouts.get`, read by the target the
 * page prefetched), and the viewer's changes to it, each saved to their own layer as it is made.
 * The page shows the changes on their way (`useMutationState`) through the contract's own
 * resolver; each is on its way until the layout was read again (its `invalidates`), so the page
 * goes straight on to the saved layout (an op that briefly applies twice meanwhile changes
 * nothing more: each sets a state). They go one at a time, in order (`scope`), with a save for
 * everyone after them.
 * `parseOptions` reads sections' options (`panelOptionsParser`). One layout is in edit mode at a
 * time (`edit-mode-store.ts`): starting claims it, and stopping, hiding or unmounting gives it
 * back. A page hidden in edit mode stays in it (Next keeps a left route in a hidden `Activity`),
 * so showing it claims again, or waits for the holder.
 */
export const useLayoutEditor = (
  target: LayoutTarget,
  parseOptions: OptionsParser,
): LayoutEditor => {
  const stored = useSurfaceLayout(target);
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const scope = { id: `layout:${target.surface}:${target.object ?? ""}` };
  const change = useMutation(orpc.layouts.update.mutationOptions({ scope }));
  const forEveryone = useMutation(orpc.layouts.saveForEveryone.mutationOptions({ scope }));
  const onTheirWay = useMutationState({
    filters: { mutationKey: orpc.layouts.update.mutationKey(), status: "pending" },
    select: (mutation) => updateLayoutInput.safeParse(mutation.state.variables),
  }).flatMap((input) => (input.success && isOf(target, input.data) ? input.data.ops : []));
  const [{ announcement, editing }, reduce] = useReducer(editorReducer, {
    announcement: "",
    editing: null,
  });
  const wide = useIsDesktop();
  const editorId = useId();
  const holder = useEditModeHolder();
  const inEditMode = editing !== null;
  const editingElsewhere = holder !== null && holder !== editorId;
  useEffect(() => {
    if (!inEditMode || editingElsewhere || !claimEditMode(editorId)) {
      return;
    }
    return () => releaseEditMode(editorId);
  }, [inEditMode, editingElsewhere, editorId]);

  // oxlint-disable-next-line react/hook-use-state -- made once for the editor's life: nothing sets it
  const [moveFocus] = useState(createMoveFocus);
  // After the frames' own effects: a frame of this commit has had its turn.
  useEffect(() => {
    moveFocus.settled();
  });

  const preview = previewLayout(stored, onTheirWay, parseOptions);
  const layout = preview.ok ? preview.layout : stored;

  // Edit mode as of the last action, for one that follows in the same event (Done, then a drop).
  const editingNow = useRef(false);
  const dispatch = (action: EditModeAction) => {
    if (action.type === "start") {
      if (!claimEditMode(editorId)) {
        return;
      }
      editingNow.current = true;
    } else if (action.type === "stop") {
      editingNow.current = false;
    } else if (action.type === "op") {
      if (!editingNow.current) {
        return;
      }
      change.mutate({ ...target, ops: [action.op], workspace });
    }
    reduce({ action, parseOptions, shown: layout });
  };

  return {
    announcement,
    dispatch,
    editing,
    editingElsewhere,
    layout,
    leave: () => dispatch({ type: "stop" }),
    moveFocus,
    previewError: preview.ok ? null : preview.error,
    reset: (audience, sectionId) => {
      const ops: LayoutOp[] = [
        sectionId === undefined ? { op: "reset" } : { id: sectionId, op: "reset" },
      ];
      const offer = ({ activityIds }: { activityIds: string[] }) =>
        offerUndo(
          sectionId === undefined ? "Layout reset" : `${titleIn(layout)(sectionId)} reset`,
          activityIds,
        );
      if (audience === "me") {
        change.mutate({ ...target, ops, workspace }, { onSuccess: offer });
      } else {
        forEveryone.mutate({ ...target, ops, workspace }, { onSuccess: offer });
      }
    },
    saveForEveryone: (sectionId) =>
      forEveryone.mutate(
        { ...target, promote: sectionId === undefined ? true : [sectionId], workspace },
        { onSuccess: ({ activityIds }) => offerUndo("Saved for everyone", activityIds) },
      ),
    sharing: forEveryone.isPending,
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

const ResetForEveryoneItem = () => {
  const { layout, reset } = useLayoutEditorContext();
  const mayShare = useMayCall(["layouts", "saveForEveryone"]);
  if (!mayShare) {
    return null;
  }
  return (
    <DropdownMenuItem
      disabled={!layout.layers.everyone.customized}
      onClick={() =>
        alertDialog.open(`Reset the ${pageNameOf(layout)} for everyone?`, {
          action: {
            label: "Reset for everyone",
            onClick: () => reset("everyone"),
            variant: "destructive",
          },
          cancel: { label: "Keep it" },
          description:
            "Everyone's layout goes back to the default. Changes people made over everyone's layout go back to it; what they changed elsewhere stays theirs.",
        })
      }
    >
      Reset for everyone
    </DropdownMenuItem>
  );
};

const ResetMenu = () => {
  const { layout, reset } = useLayoutEditorContext();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="sm" />}>
        Reset
        <ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem disabled={!layout.layers.me.customized} onClick={() => reset("me")}>
          Reset mine
        </DropdownMenuItem>
        <ResetForEveryoneItem />
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/** Whether an entry is a change of the viewer's own to this page's layout, theirs to undo now. */
const isMyUndoableChange = (entry: ActivityEntry, layout: Layout) =>
  entry.kind === "layer_updated" &&
  entry.audience === "me" &&
  entry.target.kind === layout.surface &&
  (entry.target.kind !== "record" || entry.target.objectId === layout.object?.id) &&
  entry.revertsId === null &&
  entry.undo.undoable;

/**
 * Undoes the viewer's latest change to the page (`activity.undo`). An undo's own entry is passed
 * over, so pressing it again goes further back.
 */
const UndoButton = () => {
  const { layout } = useLayoutEditorContext();
  const workspace = useWorkspaceSlug();
  const { data } = useQuery(
    orpc.activity.list.queryOptions({
      input: { kinds: ["layer_updated"], limit: 50, object: layout.object?.id, workspace },
    }),
  );
  const latest = data?.entries.find((entry) => isMyUndoableChange(entry, layout));
  const undo = useMutation(orpc.activity.undo.mutationOptions());
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={!latest}
      loading={undo.isPending}
      onClick={() => {
        if (latest) {
          undo.mutate({ activityIds: [latest.id], workspace });
        }
      }}
    >
      <Undo2Icon />
      Undo
    </Button>
  );
};

const SaveForEveryoneButton = () => {
  const { layout, saveForEveryone, sharing } = useLayoutEditorContext();
  const mayShare = useMayCall(["layouts", "saveForEveryone"]);
  if (!mayShare) {
    return null;
  }
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={!layout.layers.me.customized}
      loading={sharing}
      onClick={() => saveForEveryone()}
    >
      <UsersIcon />
      Save for everyone
    </Button>
  );
};

/**
 * Edit mode's toolbar, sticky under the page header: Reset, Save for everyone (owners and admins)
 * and Done, and a live region announcing each change. Every change is saved for the viewer as it
 * is made. Escape leaves. Below `md`, or while another layout holds edit mode, it only offers
 * Done; then Escape belongs to that layout.
 */
export const LayoutEditorToolbar = () => {
  const { announcement, editing, editingElsewhere, layout, leave, previewError, wide } =
    useLayoutEditorContext();
  useEscapeToLeave(editing !== null && !editingElsewhere, leave);
  if (!editing) {
    return null;
  }
  const editable = wide && !editingElsewhere;
  return (
    <div
      role="toolbar"
      aria-label={`Customize ${pageNameOf(layout)}`}
      className="sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b bg-background/95 px-4 py-2 backdrop-blur"
    >
      {editable ? (
        <>
          <UndoButton />
          <ResetMenu />
          {previewError ? (
            <output className="block text-sm text-destructive">{previewError}</output>
          ) : (
            <p className="text-sm text-muted-foreground">Your changes apply to you only</p>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {editingElsewhere
            ? "Finish customizing the other layout to carry on here"
            : "Customize on a wider screen"}
        </p>
      )}
      <div className="ml-auto flex items-center gap-2">
        {editable ? <SaveForEveryoneButton /> : null}
        <Button size="sm" onClick={leave}>
          Done
        </Button>
      </div>
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </div>
  );
};
