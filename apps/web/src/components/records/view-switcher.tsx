"use client";

import { useState } from "react";
import type { KeyboardEvent } from "react";
import Link from "next/link";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  CopyIcon,
  GripVerticalIcon,
  PencilIcon,
  PlusIcon,
  RepeatIcon,
  RotateCcwIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Icon } from "@repo/ui/components/icon";
import {
  Sortable,
  SortableContent,
  SortableItem,
  SortableItemHandle,
} from "@repo/ui/components/sortable";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { cn } from "cn";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { View, ViewConfig } from "@repo/contract/crm/view-schema";
import { TABLE_VIEW_TYPE } from "@repo/contract/crm/view-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { BundledPluginInfo } from "@repo/contract/plugin/plugin-schema";
import { whenFactsOf, whenHolds } from "@repo/contract/plugin/when";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import type { ClientViewType } from "@/plugins/registry";
import { appRegistry } from "@/plugins/registry";

import type { NewViewTarget } from "./new-view-dialog";
import { NewViewDialog } from "./new-view-dialog";
import { sharedConfigOf } from "./view-config";

interface ViewSwitcherProps {
  /** The view open now. */
  active: View;
  attributes: readonly Attribute[];
  /** The open view's draft: "Duplicate" and "New view" copy it. */
  config: ViewConfig;
  /** Saves the open view's pending changes (before its type is switched). */
  flush: () => Promise<void>;
  object: CrmObject;
  /** Starts or ends renaming a view; null ends it. */
  onRenamingChange: (viewId: string | null) => void;
  onSelect: (viewId: string) => void;
  /** The workspace's plugins (empty until read): a view type whose plugin is off isn't offered. */
  plugins: readonly BundledPluginInfo[];
  /**
   * The view whose name is being edited. Held by the records page, above the view that remounts,
   * so a new view opens with its name ready to type.
   */
  renamingId: string | null;
  /** The object's views the viewer sees, in order. */
  views: readonly View[];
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

/** `views` in the order `ids` names them (any it doesn't name after, as they were). */
const inOrder = (views: readonly View[], ids: readonly string[]) => {
  const rank = new Map(ids.map((id, index) => [id, index]));
  return views.toSorted((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
};

/** `ids` with the one at `from` moved to `to`. */
const moved = (ids: readonly string[], from: number, to: number) => {
  const next = [...ids];
  const [id] = next.splice(from, 1);
  if (id !== undefined) {
    next.splice(to, 0, id);
  }
  return next;
};

/** A view type's options as stored on a view parse (it can switch to it without asking). */
const hasOptionsFor = (config: ViewConfig, viewType: ClientViewType) =>
  viewType.declaration.options.safeParse(config.options[viewType.type] ?? {}).success;

/** Why a view type can't be offered on this object: the field types its `when` names. */
const missingFieldsOf = (viewType: ClientViewType) =>
  (viewType.declaration.when?.attributeTypes ?? [])
    .map((type) => appRegistry.fieldType(type)?.declaration.label.toLowerCase() ?? type)
    .join(" or ");

/**
 * The object's views as tabs, in their shared order: open, change type, and the viewer's own
 * changes to the open view saved for everyone or reset; for owners and admins, create (a table at
 * once, a type that needs options through `NewViewDialog`), rename, duplicate, reorder (drag a
 * tab's handle, or Move left/right) and delete. Each tab shows its type's icon; a view the viewer
 * has changed for themselves is marked.
 */
export const ViewSwitcher = ({
  active,
  attributes,
  config,
  flush,
  object,
  onRenamingChange: setRenamingId,
  onSelect,
  plugins,
  renamingId,
  views,
}: ViewSwitcherProps) => {
  const slug = useWorkspaceSlug();
  const mayReorder = useMayCall(["views", "reorder"]);
  const mayMake = useMayCall(["views", "create"]);
  const mayDelete = useMayCall(["views", "delete"]);
  const mayShare = useMayCall(["views", "saveForEveryone"]);
  const mayTurnOn = useMayCall(["plugins", "setEnabled"]);
  const [dialog, setDialog] = useState<NewViewTarget | null>(null);
  const offerUndo = useUndo();
  // Pending until the object's views are read again, so the new view's tab is there to open.
  const create = useMutation(orpc.views.create.mutationOptions());
  const update = useMutation(orpc.views.update.mutationOptions());
  const saveForEveryone = useMutation(orpc.views.saveForEveryone.mutationOptions());
  const remove = useMutation(orpc.views.delete.mutationOptions());
  // Shown in its new order until the views are read again.
  const reorder = useMutation(orpc.views.reorder.mutationOptions());
  const shown =
    reorder.isPending && reorder.variables ? inOrder(views, reorder.variables.views) : views;
  const ids = shown.map((view) => view.id);
  const sendOrder = (order: readonly string[]) =>
    reorder.mutate({ object: object.id, views: [...order], workspace: slug });

  const facts = whenFactsOf(object, attributes);
  const offIds = new Set(
    plugins.filter((plugin) => plugin.state === "disabled").map((plugin) => plugin.id),
  );
  const lastView = views.length <= 1;

  /** Makes a view of `viewType`: a table at once (named, then renamed), else through the dialog. */
  const newView = (viewType: ClientViewType) => {
    if (!viewType.declaration.options.safeParse({}).success) {
      setDialog({ kind: "create", viewType });
      return;
    }
    create.mutate(
      {
        config: sharedConfigOf(config),
        name: viewType.type === TABLE_VIEW_TYPE ? "New view" : viewType.declaration.title,
        object: object.id,
        type: viewType.type,
        workspace: slug,
      },
      {
        onSuccess: ({ view }) => {
          onSelect(view.id);
          setRenamingId(view.id);
        },
      },
    );
  };

  const changeTo = async (view: View, viewType: ClientViewType) => {
    if (!hasOptionsFor(config, viewType)) {
      setDialog({ kind: "change", view, viewType });
      return;
    }
    await flush();
    update.mutate(
      { object: object.id, type: viewType.type, view: view.id, workspace: slug },
      {
        onSuccess: ({ activityIds }) =>
          offerUndo(`Shown as ${viewType.declaration.title}`, activityIds),
      },
    );
  };

  const duplicate = (view: View) =>
    create.mutate(
      {
        config: sharedConfigOf(config),
        name: `${view.name} copy`,
        object: object.id,
        options: config.options[view.type] ?? {},
        type: view.type,
        workspace: slug,
      },
      {
        onSuccess: ({ view: copy }) => {
          onSelect(copy.id);
          setRenamingId(copy.id);
        },
      },
    );

  /** Makes the viewer's own changes to the view everyone's, pending ones included. */
  const share = async (view: View) => {
    await flush();
    saveForEveryone.mutate(
      { object: object.id, promote: true, view: view.id, workspace: slug },
      { onSuccess: ({ activityIds }) => offerUndo("Saved for everyone", activityIds) },
    );
  };

  /** Puts the view back to everyone's for the viewer. */
  const resetMine = async (view: View) => {
    await flush();
    update.mutate(
      { object: object.id, reset: true, view: view.id, workspace: slug },
      { onSuccess: ({ activityIds }) => offerUndo("Back to everyone's", activityIds) },
    );
  };

  const confirmDelete = (view: View) => {
    alertDialog.open(`Delete the “${view.name}” view?`, {
      action: {
        label: "Delete view",
        onClick: async () => {
          const { activityIds } = await remove.mutateAsync({
            object: object.id,
            view: view.id,
            workspace: slug,
          });
          offerUndo(`“${view.name}” deleted`, activityIds);
          const next = shown.find((candidate) => candidate.id !== view.id);
          if (next && view.id === active.id) {
            onSelect(next.id);
          }
        },
        variant: "destructive",
      },
      description: "Records aren't affected; only this view's columns, filters and sorts go.",
    });
  };

  const tab = (view: View, index: number) => {
    const isActive = view.id === active.id;
    if (renamingId === view.id) {
      return (
        <RenameInput
          initial={view.name}
          onCancel={() => setRenamingId(null)}
          onCommit={(name) => {
            setRenamingId(null);
            saveForEveryone.mutate({ name, object: object.id, view: view.id, workspace: slug });
          }}
        />
      );
    }
    const viewType = appRegistry.viewType(view.type);
    const others = appRegistry.viewTypes.filter(
      (candidate) =>
        candidate.type !== view.type &&
        !offIds.has(candidate.pluginId) &&
        whenHolds(candidate.declaration.when, facts),
    );
    const changed = view.mine.length > 0;
    return (
      <div
        className={cn(
          "group/tab flex h-7 shrink-0 items-center rounded-md text-sm",
          isActive ? "bg-accent text-accent-foreground" : "text-muted-foreground",
        )}
      >
        {mayReorder ? (
          <SortableItemHandle
            aria-label={`Reorder ${view.name}`}
            className="flex h-full w-4 items-center justify-center rounded-l-md opacity-0 outline-none group-hover/tab:opacity-60 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <GripVerticalIcon className="size-3" />
          </SortableItemHandle>
        ) : null}
        <button
          type="button"
          role="tab"
          aria-selected={isActive}
          onClick={() => onSelect(view.id)}
          onDoubleClick={mayShare ? () => setRenamingId(view.id) : undefined}
          className="flex h-full items-center gap-1.5 rounded-md px-2 font-medium outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <Icon name={viewType?.declaration.icon ?? "table"} className="size-3.5" />
          <span className="max-w-40 truncate">{view.name}</span>
          {changed ? (
            <Tooltip>
              <TooltipTrigger
                render={<span />}
                aria-label="You changed this view: only you see your changes"
                className="flex items-center"
              >
                <span className="size-1.5 rounded-full bg-primary" />
              </TooltipTrigger>
              <TooltipContent>You changed this view: only you see your changes</TooltipContent>
            </Tooltip>
          ) : null}
        </button>
        {isActive ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`${view.name} view options`}
              className="-ml-1 flex size-6 items-center justify-center rounded-md outline-none hover:bg-background/60 focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <ChevronDownIcon className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-48">
              {changed && mayShare ? (
                <DropdownMenuItem
                  onClick={() => {
                    void share(view);
                  }}
                >
                  <UsersIcon />
                  Save for everyone
                </DropdownMenuItem>
              ) : null}
              {changed ? (
                <DropdownMenuItem
                  onClick={() => {
                    void resetMine(view);
                  }}
                >
                  <RotateCcwIcon />
                  Reset my changes
                </DropdownMenuItem>
              ) : null}
              {changed ? <DropdownMenuSeparator /> : null}
              {mayShare ? (
                <DropdownMenuItem onClick={() => setRenamingId(view.id)}>
                  <PencilIcon />
                  Rename
                </DropdownMenuItem>
              ) : null}
              {mayMake ? (
                <DropdownMenuItem onClick={() => duplicate(view)}>
                  <CopyIcon />
                  Duplicate
                </DropdownMenuItem>
              ) : null}
              {mayReorder ? (
                <>
                  <DropdownMenuItem
                    disabled={index === 0}
                    onClick={() => sendOrder(moved(ids, index, index - 1))}
                  >
                    <ArrowLeftIcon />
                    Move left
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={index === shown.length - 1}
                    onClick={() => sendOrder(moved(ids, index, index + 1))}
                  >
                    <ArrowRightIcon />
                    Move right
                  </DropdownMenuItem>
                </>
              ) : null}
              {others.length > 0 ? (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <RepeatIcon />
                    Change to
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {others.map((candidate) => (
                      <DropdownMenuItem
                        key={candidate.type}
                        onClick={() => {
                          void changeTo(view, candidate);
                        }}
                      >
                        <Icon name={candidate.declaration.icon} />
                        {candidate.declaration.title}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              ) : null}
              {mayDelete ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={lastView}
                    onClick={() => confirmDelete(view)}
                  >
                    <Trash2Icon />
                    Delete view
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    );
  };

  return (
    <div className="flex min-w-0 items-center gap-0.5">
      <Sortable
        orientation="horizontal"
        value={ids}
        getItemValue={(id) => id}
        onValueChange={sendOrder}
      >
        <SortableContent
          role="tablist"
          aria-label={`${object.labelPlural} views`}
          className="flex min-w-0 items-center gap-0.5 overflow-x-auto"
        >
          {shown.map((view, index) => (
            <SortableItem key={view.id} value={view.id} className="shrink-0">
              {tab(view, index)}
            </SortableItem>
          ))}
        </SortableContent>
      </Sortable>
      {mayMake ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="xs"
                className="shrink-0 text-muted-foreground"
                loading={create.isPending}
              />
            }
          >
            <PlusIcon />
            New view
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-60">
            {appRegistry.viewTypes.map((viewType) => {
              const { declaration } = viewType;
              if (offIds.has(viewType.pluginId)) {
                return mayTurnOn ? (
                  <DropdownMenuItem
                    key={viewType.type}
                    render={<Link href={settingsHref(slug, `plugins/${viewType.pluginId}`)} />}
                  >
                    <Icon name={declaration.icon} />
                    <span className="flex-1">{declaration.title} — turned off</span>
                    <span className="text-xs text-muted-foreground">Turn on</span>
                  </DropdownMenuItem>
                ) : null;
              }
              if (!whenHolds(declaration.when, facts)) {
                return (
                  <Tooltip key={viewType.type}>
                    <TooltipTrigger render={<div />}>
                      <DropdownMenuItem disabled>
                        <Icon name={declaration.icon} />
                        {declaration.title}
                      </DropdownMenuItem>
                    </TooltipTrigger>
                    <TooltipContent>Add a {missingFieldsOf(viewType)} field first</TooltipContent>
                  </Tooltip>
                );
              }
              return (
                <DropdownMenuItem key={viewType.type} onClick={() => newView(viewType)}>
                  <Icon name={declaration.icon} />
                  {declaration.title}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <NewViewDialog
        attributes={attributes}
        config={sharedConfigOf(config)}
        flush={flush}
        object={object}
        onDone={onSelect}
        onOpenChange={(open) => {
          if (!open) {
            setDialog(null);
          }
        }}
        target={dialog}
      />
    </div>
  );
};
