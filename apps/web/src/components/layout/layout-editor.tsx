"use client";

import type { Layout, LayoutOp, LayoutTarget } from "@repo/contract/layout/layout-schema";
import { placesSection, updateLayoutInput } from "@repo/contract/layout/layout-schema";
import type { OptionsParser } from "@repo/contract/layout/resolve-layout";
import { PLACES } from "@repo/contract/plugin/places";
import { useMayCall } from "@repo/plugin-sdk/app";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import type { MoveFocus } from "@repo/ui/lib/move-focus";
import { createMoveFocus } from "@repo/ui/lib/move-focus";
import { noop, useMutation, useMutationState, useSuspenseQuery } from "@tanstack/react-query";
import { ChevronDownIcon, Undo2Icon, UsersIcon } from "lucide-react";
import { createContext, use, useEffect, useEffectEvent, useState } from "react";
import type { ReactNode } from "react";

import { useUndo } from "#/components/activity/use-undo.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

import type { EditBlock, EditMode } from "./edit-mode.ts";
import { ownsEditMode, useEditMode } from "./edit-mode.ts";
import { previewLayout, titleIn } from "./layout-preview.ts";

export const useLayout = (target: LayoutTarget) => {
  const workspace = useWorkspaceSlug();

  return useSuspenseQuery(orpc.layouts.get.queryOptions({ input: { ...target, workspace } })).data
    .layout;
};

/** A change is dropped unless this layout is editing (`edit-mode.ts`). */
type LayoutEditorAction = { type: "start" } | { type: "stop" } | { op: LayoutOp; type: "op" };

export interface LayoutEditor {
  /** Announced to screen readers: what the last change did. */
  announcement: string;
  dispatch: (action: LayoutEditorAction) => void;
  /** The stored layout with the viewer's in-flight changes applied. */
  layout: Layout;
  mode: EditMode;
  moveFocus: MoveFocus;
  /** In-flight changes that no longer apply to the stored layout. */
  previewError: string | null;
  /** Absent, like saveForEveryone, for whoever may not change everyone's layout. */
  resetForEveryone?: (sectionId?: string) => void;
  resetMine: () => void;
  saveForEveryone?: (sectionId?: string) => void;
  /** One of the viewer's own changes, a reset among them, is on its way. */
  saving: boolean;
  sharing: boolean;
  /** Undoes the viewer's latest change made here; absent while there is none. */
  undoLast?: () => void;
  undoing: boolean;
}

const LayoutEditorContext = createContext<LayoutEditor | null>(null);

export const useLayoutEditorContext = () => {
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

const announcementOf = (op: LayoutOp, layout: Layout) => {
  if (op.op === "reset") {
    return op.id === undefined ? "Layout reset" : `${titleIn(layout)(op.id)} reset`;
  }

  if (op.op === "frame") {
    return op.frame === "editor" ? "Editor shown" : "Editor hidden";
  }

  const title = titleIn(layout)(op.id);

  switch (op.op) {
    case "configure": {
      return `${title} configured`;
    }

    case "hide": {
      return `${title} hidden`;
    }

    case "theme": {
      return `Theme set to ${title}`;
    }

    case "move":
    case "show": {
      const place = layout.places.find((candidate) =>
        candidate.sections.some((section) => section.id === op.id),
      );

      const index = place?.sections.findIndex((section) => section.id === op.id) ?? -1;

      if (op.op === "show" && !placesSection(op)) {
        return `${title} shown`;
      }

      return place && index !== -1
        ? `${title} moved to position ${index + 1} of ${place.sections.length} in ${PLACES[place.place].title}`
        : `${title} moved`;
    }

    default: {
      const exhaustive: never = op;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const isOf = (target: LayoutTarget, input: LayoutTarget) =>
  input.surface === target.surface && input.object === target.object;

/**
 * Each change saves to the viewer's own layer as it is made, one at a time (`scope`). The page
 * shows in-flight changes (`useMutationState`) until the layout is read again, so it goes straight
 * on to the saved one (an op applied twice meanwhile is harmless: each sets a state). Undo goes
 * back through the changes made here, newest first; an undo's own entries never join them. Edit
 * mode, one layout at a time, is `edit-mode.ts`.
 */
export const useLayoutEditor = (target: LayoutTarget, parseOptions: OptionsParser) => {
  const stored = useLayout(target);
  const workspace = useWorkspaceSlug();
  const mayShare = useMayCall(["layouts", "saveForEveryone"]);
  const offerUndo = useUndo();
  const scope = { id: `layout:${target.surface}:${target.object ?? ""}` };
  const [undoable, setUndoable] = useState<readonly (readonly string[])[]>([]);

  const change = useMutation(
    orpc.layouts.update.mutationOptions({
      onSuccess: ({ activityIds }) => {
        if (activityIds.length > 0) {
          setUndoable((stack) => [...stack, activityIds]);
        }
      },
      scope,
    }),
  );

  const undo = useMutation(orpc.activity.undo.mutationOptions({ scope }));
  const latest = undoable.at(-1);
  const forEveryone = useMutation(orpc.layouts.saveForEveryone.mutationOptions({ scope }));

  const onTheirWay = useMutationState({
    filters: { mutationKey: orpc.layouts.update.mutationKey(), status: "pending" },
    select: (mutation) => updateLayoutInput.safeParse(mutation.state.variables),
  }).flatMap((input) => (input.success && isOf(target, input.data) ? input.data.ops : []));

  const { mode, send } = useEditMode();
  const [announcement, setAnnouncement] = useState("");

  // oxlint-disable-next-line react/hook-use-state -- made once for the editor's life: nothing sets it
  const [moveFocus] = useState(createMoveFocus);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- DOM focus that follows a "Move to" (`moveFocus`): after the editable sections' own effects, each section of this commit has had its turn, so a section still followed mounted nowhere and is let go
  useEffect(() => {
    moveFocus.settled();
  });

  const preview = previewLayout(stored, onTheirWay, parseOptions);
  const layout = preview.ok ? preview.layout : stored;

  const dispatch = (action: LayoutEditorAction) => {
    if (action.type !== "op") {
      send(action.type);

      return;
    }

    if (!send("write").ok) {
      return;
    }

    change.mutate({ ...target, ops: [action.op], workspace });
    const next = previewLayout(layout, [action.op], parseOptions);
    setAnnouncement(announcementOf(action.op, next.ok ? next.layout : layout));
  };

  return {
    announcement,
    dispatch,
    layout,
    mode,
    moveFocus,
    previewError: preview.ok ? null : preview.error,
    resetMine: () => {
      change.mutate(
        { ...target, ops: [{ op: "reset" }], workspace },
        {
          onSuccess: ({ activityIds }) => {
            offerUndo("Layout reset", activityIds, () => {
              setUndoable((stack) => stack.filter((ids) => ids !== activityIds));
            });
          },
        },
      );
    },
    ...(mayShare && {
      resetForEveryone: (sectionId?: string) => {
        const op: LayoutOp =
          sectionId === undefined ? { op: "reset" } : { id: sectionId, op: "reset" };

        forEveryone.mutate(
          { ...target, ops: [op], workspace },
          {
            onSuccess: ({ activityIds }) => {
              offerUndo(announcementOf(op, layout), activityIds);
            },
          },
        );
      },
      saveForEveryone: (sectionId?: string) => {
        forEveryone.mutate(
          { ...target, promote: sectionId === undefined ? true : [sectionId], workspace },
          {
            onSuccess: ({ activityIds }) => {
              offerUndo("Saved for everyone", activityIds);
            },
          },
        );
      },
    }),
    saving: change.isPending,
    sharing: forEveryone.isPending,
    ...(latest && {
      undoLast: () => {
        setUndoable((stack) => stack.slice(0, -1));
        undo.mutate({ activityIds: [...latest], workspace });
      },
    }),
    undoing: undo.isPending,
  };
};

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
      const exhaustive: never = layout.surface;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const useEscapeToLeave = (owned: boolean, leave: () => void) => {
  const onEscape = useEffectEvent(leave);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the window's keydown listener, while this layout holds edit mode
  useEffect(() => {
    if (!owned) {
      return noop;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;

      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !target?.closest(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-slot="chat-bar"]',
        )
      ) {
        onEscape();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [owned]);
};

const ResetForEveryoneItem = () => {
  const { layout, resetForEveryone } = useLayoutEditorContext();

  if (!resetForEveryone) {
    return null;
  }

  return (
    <DropdownMenuItem
      disabled={!layout.layers.everyone.customized}
      onClick={() => {
        alertDialog.open(`Reset the ${pageNameOf(layout)} for everyone?`, {
          action: {
            label: "Reset for everyone",
            onClick: () => {
              resetForEveryone();
            },
            variant: "destructive",
          },
          cancel: { label: "Keep it" },
          description:
            "Everyone's layout goes back to the default. Changes people made over everyone's layout go back to it; what they changed elsewhere stays theirs.",
        });
      }}
    >
      Reset for everyone
    </DropdownMenuItem>
  );
};

const ResetMenu = () => {
  const { layout, resetMine } = useLayoutEditorContext();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="sm" />}>
        Reset
        <ChevronDownIcon data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem disabled={!layout.layers.me.customized} onClick={resetMine}>
          Reset mine
        </DropdownMenuItem>
        <ResetForEveryoneItem />
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const UndoButton = () => {
  const { undoLast, undoing } = useLayoutEditorContext();

  return (
    <Button variant="ghost" size="sm" disabled={!undoLast} loading={undoing} onClick={undoLast}>
      <Undo2Icon data-icon="inline-start" />
      Undo
    </Button>
  );
};

const SaveForEveryoneButton = () => {
  const { layout, saveForEveryone, sharing } = useLayoutEditorContext();

  if (!saveForEveryone) {
    return null;
  }

  return (
    <Button
      variant="secondary"
      size="sm"
      disabled={!layout.layers.me.customized}
      loading={sharing}
      onClick={() => {
        saveForEveryone();
      }}
    >
      <UsersIcon data-icon="inline-start" />
      Save for everyone
    </Button>
  );
};

const PAUSED: Record<EditBlock, string> = {
  elsewhere: "Finish customizing the other layout to carry on here",
  narrow: "Customize on a wider screen",
};

/** While another layout holds edit mode, Escape belongs to that one. */
export const LayoutEditorToolbar = () => {
  const { announcement, dispatch, layout, mode, previewError } = useLayoutEditorContext();

  const leave = () => {
    dispatch({ type: "stop" });
  };

  useEscapeToLeave(ownsEditMode(mode), leave);

  if (mode.kind === "viewing") {
    return null;
  }

  const editable = mode.kind === "editing";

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
          {previewError !== null && previewError !== "" ? (
            <output className="block text-sm text-destructive">{previewError}</output>
          ) : (
            <p className="text-sm text-muted-foreground">Changes save to Just me</p>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{PAUSED[mode.reason]}</p>
      )}
      <div className="ml-auto flex flex-wrap items-center gap-2">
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
