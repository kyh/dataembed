"use client";

import { useState } from "react";
import type { KeyboardEvent } from "react";
import {
  ChevronDownIcon,
  CopyIcon,
  PencilIcon,
  PlusIcon,
  TableIcon,
  Trash2Icon,
} from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { cn } from "cn";

import type { View, ViewConfig } from "@repo/contract/crm/view-schema";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/react";

import { savableConfig } from "./view-config";

interface ViewTabsProps {
  activeViewId: string | null;
  /** The active view's live configuration, copied by "Duplicate" and "New view". */
  currentConfig: ViewConfig;
  objectId: string;
  /** Starts or ends renaming a view; null ends it. */
  onRenamingChange: (viewId: string | null) => void;
  onSelect: (viewId: string) => void;
  /**
   * The view whose name is being edited. Held by the records page, above the grid that remounts
   * per view, so a new view opens with its name ready to type.
   */
  renamingId: string | null;
  views: View[];
}

const RenameInput = ({
  initial,
  onCancel,
  onCommit,
}: {
  initial: string;
  onCancel: () => void;
  onCommit: (name: string) => void;
}) => {
  const [name, setName] = useState(initial);
  const commit = () => {
    const trimmed = name.trim();
    if (trimmed === "" || trimmed === initial) {
      onCancel();
    } else {
      onCommit(trimmed);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  };
  return (
    <input
      autoFocus
      aria-label="View name"
      className="h-7 w-36 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      value={name}
      maxLength={80}
      onChange={(event) => setName(event.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  );
};

/** The object's saved views as tabs: switch, create, rename, duplicate, delete. */
export const ViewTabs = ({
  activeViewId,
  currentConfig,
  objectId,
  onRenamingChange: setRenamingId,
  onSelect,
  renamingId,
  views,
}: ViewTabsProps) => {
  const queryClient = useQueryClient();
  const invalidateViews = () => queryClient.invalidateQueries({ queryKey: orpc.objects.get.key() });

  const create = useMutation(
    orpc.views.create.mutationOptions({
      onError: (error) => showError(error),
      onSuccess: async ({ view }) => {
        await invalidateViews();
        onSelect(view.id);
        setRenamingId(view.id);
      },
    }),
  );
  const rename = useMutation(
    orpc.views.update.mutationOptions({
      onError: (error) => showError(error),
      onSuccess: invalidateViews,
    }),
  );
  const remove = useMutation(orpc.views.delete.mutationOptions({ onSuccess: invalidateViews }));

  const addView = (name: string) =>
    create.mutate({
      config: savableConfig(currentConfig),
      name,
      object: objectId,
    });

  const confirmDelete = (view: View) => {
    alertDialog.open(`Delete the “${view.name}” view?`, {
      action: {
        label: "Delete view",
        onClick: async () => {
          try {
            await remove.mutateAsync({ object: objectId, view: view.id });
          } catch (error) {
            showError(error instanceof Error ? error : "Couldn't delete the view.");
            return;
          }
          const next = views.find((candidate) => candidate.id !== view.id);
          if (next && view.id === activeViewId) {
            onSelect(next.id);
          }
        },
      },
      cancel: { label: "Cancel" },
      description: "Records aren't affected; only this view's columns, filters and sorts go.",
    });
  };

  return (
    <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto" role="tablist">
      {views.map((view) => {
        const active = view.id === activeViewId;
        if (renamingId === view.id) {
          return (
            <RenameInput
              key={view.id}
              initial={view.name}
              onCancel={() => setRenamingId(null)}
              onCommit={(name) => {
                setRenamingId(null);
                rename.mutate({ name, object: objectId, view: view.id });
              }}
            />
          );
        }
        return (
          <div
            key={view.id}
            className={cn(
              "flex h-7 shrink-0 items-center rounded-md text-sm",
              active ? "bg-accent text-accent-foreground" : "text-muted-foreground",
            )}
          >
            <button
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelect(view.id)}
              onDoubleClick={() => setRenamingId(view.id)}
              className="flex h-full items-center gap-1.5 rounded-md px-2 font-medium outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <TableIcon className="size-3.5" />
              <span className="max-w-40 truncate">{view.name}</span>
            </button>
            {active ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={`${view.name} view options`}
                  className="-ml-1 flex size-6 items-center justify-center rounded-md outline-none hover:bg-background/60 focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <ChevronDownIcon className="size-3.5" />
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-44">
                  <DropdownMenuItem onClick={() => setRenamingId(view.id)}>
                    <PencilIcon />
                    Rename
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => addView(`${view.name} copy`)}>
                    <CopyIcon />
                    Duplicate
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={views.length <= 1}
                    onClick={() => confirmDelete(view)}
                  >
                    <Trash2Icon />
                    Delete view
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        );
      })}
      <Button
        variant="ghost"
        size="xs"
        className="shrink-0 text-muted-foreground"
        loading={create.isPending}
        onClick={() => addView("New view")}
      >
        <PlusIcon />
        New view
      </Button>
    </div>
  );
};
