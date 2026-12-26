"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import type { BundledPluginSummary } from "@repo/contract/plugin/plugin-schema";
import { contributionStateOf, whenFactsOf } from "@repo/contract/plugin/when";
import type { View, ViewConfig } from "@repo/contract/view/view-schema";
import { TABLE_VIEW_TYPE } from "@repo/contract/view/view-schema";
import { pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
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
  arrayMove,
  Sortable,
  SortableContent,
  SortableItem,
  SortableItemHandle,
} from "@repo/ui/components/sortable";
import { Tabs, TabsList, TabsTrigger } from "@repo/ui/components/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { useMutation } from "@tanstack/react-query";
import { cn } from "cn";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  CopyIcon,
  GripVerticalIcon,
  PencilIcon,
  PlusIcon,
  RepeatIcon,
  Trash2Icon,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { KeyboardEvent } from "react";

import { useUndo } from "#/components/activity/use-undo.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { inOrder } from "#/components/settings/in-order.ts";
import { useViewLinkMenu } from "#/components/view-links/view-link-menu.tsx";
import { orpc } from "#/orpc/client.ts";
import type { ClientViewType } from "#/plugin-host/registry.ts";
import { appRegistry } from "#/plugin-host/registry.ts";

import type { NewViewTarget } from "./new-view-dialog.tsx";
import { NewViewDialog } from "./new-view-dialog.tsx";
import { newViewConfigOf } from "./view-config.ts";

interface ViewSwitcherProps {
  active: View;
  fields: readonly Field[];
  /** The open view's draft: "Duplicate" copies it. */
  config: ViewConfig;
  /** Saves the open view's pending changes before its type is switched; rejects if it can't. */
  requireSaved: () => Promise<void>;
  object: DataObject;
  onRenamingChange: (viewId: string | null) => void;
  onSelect: (viewId: string) => void;
  /** Empty until read: no view type is offered until then, nor one whose plugin is off. */
  plugins: readonly BundledPluginSummary[];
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
      className="h-6.5 w-36 rounded-md border border-input bg-field px-2 text-[12.5px] font-medium outline-none focus-visible:border-ring"
      value={name}
      maxLength={80}
      onChange={(event) => {
        setName(event.target.value);
      }}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  );
};

const hasOptionsFor = (config: ViewConfig, viewType: ClientViewType) =>
  viewType.declaration.options.safeParse(config.options[viewType.type] ?? {}).success;

const missingFieldsOf = (viewType: ClientViewType) =>
  (viewType.declaration.when?.fieldTypes ?? [])
    .map((type) => appRegistry.fieldType(type)?.declaration.label.toLowerCase() ?? type)
    .join(" or ");

export const ViewSwitcher = ({
  active,
  fields,
  config,
  requireSaved,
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
  const mayChange = useMayCall(["views", "update"]);
  const mayDelete = useMayCall(["views", "delete"]);
  const mayShare = useMayCall(["views", "saveForEveryone"]);
  const mayTurnOn = useMayCall(["plugins", "setEnabled"]);
  const links = useViewLinkMenu(object.id, active);
  const [dialog, setDialog] = useState<NewViewTarget | null>(null);
  const offerUndo = useUndo();
  const create = useMutation(orpc.views.create.mutationOptions());
  const update = useMutation(orpc.views.update.mutationOptions({ onMutate: requireSaved }));
  const saveForEveryone = useMutation(orpc.views.saveForEveryone.mutationOptions());
  const remove = useMutation(orpc.views.delete.mutationOptions());
  const reorder = useMutation(orpc.views.reorder.mutationOptions({ scope: { id: object.id } }));

  const shown = reorder.isPending ? inOrder(views, reorder.variables.views) : views;

  const ids = shown.map((view) => view.id);

  const sendOrder = (order: readonly string[]) => {
    reorder.mutate(
      { object: object.id, views: [...order], workspace: slug },
      {
        onSuccess: ({ activityIds }) => {
          offerUndo("Views reordered", activityIds);
        },
      },
    );
  };

  const facts = whenFactsOf(object, fields);

  const offIds = new Set(
    plugins.filter((plugin) => plugin.status.state === "disabled").map((plugin) => plugin.id),
  );

  const stateOf = (viewType: ClientViewType) =>
    contributionStateOf(
      { on: plugins.length > 0 && !offIds.has(viewType.pluginId), when: viewType.declaration.when },
      facts,
    );

  const lastView = views.length <= 1;

  const openCreated = ({ view }: { view: View }) => {
    onSelect(view.id);
    setRenamingId(view.id);
  };

  const newView = (viewType: ClientViewType) => {
    if (!viewType.declaration.options.safeParse({}).success) {
      setDialog({ kind: "create", viewType });

      return;
    }

    create.mutate(
      {
        name: viewType.type === TABLE_VIEW_TYPE ? "New view" : viewType.declaration.title,
        object: object.id,
        type: viewType.type,
        workspace: slug,
      },
      { onSuccess: openCreated },
    );
  };

  const offerShownAs = (viewType: ClientViewType, { activityIds }: { activityIds: string[] }) => {
    offerUndo(`Shown as ${viewType.declaration.title}`, activityIds);
  };

  const changeTo = (view: View, viewType: ClientViewType) => {
    if (!hasOptionsFor(config, viewType)) {
      setDialog({ kind: "change", view, viewType });

      return;
    }

    update.mutate(
      { object: object.id, type: viewType.type, view: view.id, workspace: slug },
      {
        onSuccess: (changed) => {
          offerShownAs(viewType, changed);
        },
      },
    );
  };

  const duplicate = (view: View) => {
    create.mutate(
      {
        config: newViewConfigOf(config),
        name: `${view.name} copy`,
        object: object.id,
        options: config.options[view.type] ?? {},
        type: view.type,
        workspace: slug,
      },
      { onSuccess: openCreated },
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

  const renaming = saveForEveryone.isPending ? saveForEveryone.variables : null;
  const retyping = update.isPending ? update.variables : null;

  const onItsWay = (view: View) => {
    const changingType = retyping?.view === view.id;

    return {
      changingType,
      name: (renaming?.view === view.id ? renaming.name : undefined) ?? view.name,
      type: (changingType ? retyping.type : undefined) ?? view.type,
    };
  };

  const tab = (view: View, index: number) => {
    const isActive = view.id === active.id;

    if (renamingId === view.id) {
      return (
        <RenameInput
          initial={view.name}
          onCancel={() => {
            setRenamingId(null);
          }}
          onCommit={(name) => {
            setRenamingId(null);
            saveForEveryone.mutate(
              { name, object: object.id, view: view.id, workspace: slug },
              {
                onSuccess: ({ activityIds }) => {
                  offerUndo(`Renamed to “${name}”`, activityIds);
                },
              },
            );
          }}
        />
      );
    }

    const { changingType, name, type } = onItsWay(view);
    const viewType = appRegistry.viewType(type);

    const others = appRegistry.viewTypes.filter(
      (candidate) => candidate.type !== type && stateOf(candidate) === "available",
    );

    const changed = view.mine.length > 0;

    return (
      <div
        className={cn(
          "group/tab relative flex h-6.5 shrink-0 items-center rounded-md touch:h-9",
          isActive
            ? "bg-fill-selected text-foreground"
            : "text-subtle-foreground hover:bg-fill-hover hover:text-foreground",
        )}
      >
        {mayReorder ? (
          <SortableItemHandle
            aria-label={`Reorder ${name}`}
            className="absolute inset-y-0 -left-1 z-1 flex w-3 items-center justify-center rounded-sm opacity-0 outline-none group-hover/tab:opacity-60 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <GripVerticalIcon className="size-3" />
          </SortableItemHandle>
        ) : null}
        <TabsTrigger
          value={view.id}
          onDoubleClick={
            mayShare
              ? () => {
                  setRenamingId(view.id);
                }
              : undefined
          }
          className="text-inherit group-data-[variant=line]/tabs-list:h-full group-data-[variant=line]/tabs-list:hover:bg-transparent group-data-[variant=line]/tabs-list:data-active:bg-transparent"
        >
          <Icon name={viewType?.declaration.icon ?? "table"} className="size-3.5" />
          <span className="max-w-40 truncate">{name}</span>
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
        </TabsTrigger>
        {isActive && mayChange ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`${name} view options`}
              className="-ml-1.5 mr-0.5 flex size-5 items-center justify-center rounded-sm text-subtle-foreground outline-none hover:bg-fill-strong hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <ChevronDownIcon className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-48">
              {mayShare ? (
                <DropdownMenuItem
                  onClick={() => {
                    setRenamingId(view.id);
                  }}
                >
                  <PencilIcon />
                  Rename
                </DropdownMenuItem>
              ) : null}
              {mayMake && view.typeState === "available" ? (
                <DropdownMenuItem
                  onClick={() => {
                    duplicate(view);
                  }}
                >
                  <CopyIcon />
                  Duplicate
                </DropdownMenuItem>
              ) : null}
              {mayReorder ? (
                <>
                  <DropdownMenuItem
                    disabled={index === 0}
                    onClick={() => {
                      sendOrder(arrayMove(ids, index, index - 1));
                    }}
                  >
                    <ArrowLeftIcon />
                    Move left
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={index === shown.length - 1}
                    onClick={() => {
                      sendOrder(arrayMove(ids, index, index + 1));
                    }}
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
                        disabled={changingType}
                        onClick={() => {
                          changeTo(view, candidate);
                        }}
                      >
                        <Icon name={candidate.declaration.icon} />
                        {candidate.declaration.title}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              ) : null}
              {links.items}
              {mayDelete ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={lastView}
                    onClick={() => {
                      confirmDelete(view);
                    }}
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
    <Tabs
      value={active.id}
      onValueChange={(next: string) => {
        onSelect(next);
      }}
      className="min-w-0 items-center gap-1 data-horizontal:flex-row"
    >
      <Sortable
        orientation="horizontal"
        value={ids}
        getItemValue={(id) => id}
        onValueChange={sendOrder}
      >
        <SortableContent
          render={
            <TabsList
              variant="line"
              aria-label={`${object.labelPlural} views`}
              className="min-w-0 justify-start gap-0.5 overflow-x-auto p-0 group-data-horizontal/tabs:h-auto"
              onKeyDown={(event) => {
                if (!(event.target instanceof Element && event.target.matches('[role="tab"]'))) {
                  event.preventBaseUIHandler();
                }
              }}
            />
          }
        >
          {shown.map((view, index) => (
            <SortableItem key={view.id} value={view.id} className="shrink-0">
              {tab(view, index)}
            </SortableItem>
          ))}
        </SortableContent>
      </Sortable>
      {mayMake && plugins.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="New view"
                className="shrink-0 touch:size-9"
                loading={create.isPending}
              />
            }
          >
            <PlusIcon />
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
                    <DropdownMenuItem
                      key={viewType.type}
                      onClick={() => {
                        newView(viewType);
                      }}
                    >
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
      {links.dialogs}
      {dialog ? (
        <NewViewDialog
          key={`${dialog.kind}:${dialog.viewType.type}`}
          fields={fields}
          requireSaved={requireSaved}
          object={object}
          onChanged={(changed) => {
            offerShownAs(dialog.viewType, changed);
          }}
          onClose={() => {
            setDialog(null);
          }}
          onDone={onSelect}
          target={dialog}
        />
      ) : null}
    </Tabs>
  );
};
