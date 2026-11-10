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
import { contributionStateOf, whenFactsOf } from "@repo/contract/plugin/when";
import { pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import type { ClientViewType } from "@/plugins/registry";
import { appRegistry } from "@/plugins/registry";

import type { NewViewTarget } from "./new-view-dialog";
import { NewViewDialog } from "./new-view-dialog";
import type { ViewCustomization } from "./use-view-customization";
import type { ViewSaveOutcome } from "./use-view-layer";
import { newViewConfigOf } from "./view-config";

interface ViewSwitcherProps {
  active: View;
  attributes: readonly Attribute[];
  /** The open view's draft: "Duplicate" and "New view" copy it. */
  config: ViewConfig;
  /** The open view's: its tab menu saves for everyone and resets through it. */
  customization: ViewCustomization;
  /** Saves the open view's pending changes (before its type is switched). */
  flush: () => Promise<ViewSaveOutcome>;
  object: CrmObject;
  onRenamingChange: (viewId: string | null) => void;
  onSelect: (viewId: string) => void;
  /** Empty until read: a view type whose plugin is off isn't offered. */
  plugins: readonly BundledPluginInfo[];
  /** Held above the view that remounts, so a new view opens with its name ready to type. */
  renamingId: string | null;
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

/** Views `ids` doesn't name go after, as they were. */
const inOrder = (views: readonly View[], ids: readonly string[]) => {
  const rank = new Map(ids.map((id, index) => [id, index]));
  return views.toSorted((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
};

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

const missingFieldsOf = (viewType: ClientViewType) =>
  (viewType.declaration.when?.attributeTypes ?? [])
    .map((type) => appRegistry.fieldType(type)?.declaration.label.toLowerCase() ?? type)
    .join(" or ");

export const ViewSwitcher = ({
  active,
  attributes,
  config,
  customization: { reset: resetMine, saveForEveryone: shareMine },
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
    plugins.filter((plugin) => plugin.status.state === "disabled").map((plugin) => plugin.id),
  );
  const stateOf = (viewType: ClientViewType) =>
    contributionStateOf(
      { on: !offIds.has(viewType.pluginId), when: viewType.declaration.when },
      facts,
    );
  const lastView = views.length <= 1;

  /** A table at once (named, then renamed); a type that needs options through the dialog. */
  const newView = (viewType: ClientViewType) => {
    if (!viewType.declaration.options.safeParse({}).success) {
      setDialog({ kind: "create", viewType });
      return;
    }
    create.mutate(
      {
        config: newViewConfigOf(config),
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
    // A switch remounts the view, which would drop a draft the view refused.
    if ((await flush()) === "failed") {
      return;
    }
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
        config: newViewConfigOf(config),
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
      (candidate) => candidate.type !== view.type && stateOf(candidate) === "available",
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
              {changed && shareMine ? (
                <DropdownMenuItem onClick={shareMine}>
                  <UsersIcon />
                  Save for everyone
                </DropdownMenuItem>
              ) : null}
              {changed ? (
                <DropdownMenuItem onClick={() => resetMine()}>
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
              const state = stateOf(viewType);
              switch (state) {
                case "plugin_off": {
                  return mayTurnOn ? (
                    <DropdownMenuItem
                      key={viewType.type}
                      render={<Link href={pluginSettingsHref(slug, viewType.pluginId)} />}
                    >
                      <Icon name={declaration.icon} />
                      <span className="flex-1">{declaration.title} — turned off</span>
                      <span className="text-xs text-muted-foreground">Turn on</span>
                    </DropdownMenuItem>
                  ) : null;
                }
                case "not_applicable": {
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
                case "available": {
                  return (
                    <DropdownMenuItem key={viewType.type} onClick={() => newView(viewType)}>
                      <Icon name={declaration.icon} />
                      {declaration.title}
                    </DropdownMenuItem>
                  );
                }
                default: {
                  return state satisfies never;
                }
              }
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <NewViewDialog
        attributes={attributes}
        config={newViewConfigOf(config)}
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
