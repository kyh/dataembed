"use client";

import { Button } from "@repo/ui/components/button";
import { Kbd } from "@repo/ui/components/kbd";
import {
  Sortable,
  SortableContent,
  SortableItem,
  SortableItemHandle,
} from "@repo/ui/components/sortable";
import { Tabs, TabsList, TabsTrigger } from "@repo/ui/components/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { cn } from "cn";
import { GripVerticalIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import type { KeyboardEvent } from "react";

import { SHORTCUTS } from "#/lib/shortcuts.ts";

import type { SqlTab, SqlTabs, SqlTabsAction } from "./use-sql-tabs.ts";
import { MAX_SQL_TABS } from "./use-sql-tabs.ts";

const TabName = ({
  initial,
  onDone,
}: {
  initial: string;
  onDone: (name: string | null) => void;
}) => {
  const [name, setName] = useState(initial);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      onDone(name);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onDone(null);
    }
  };

  return (
    <input
      autoFocus
      aria-label="Tab name"
      className="h-6.5 w-32 rounded-md border border-input bg-field px-2 text-[12.5px] font-medium outline-none focus-visible:border-ring"
      maxLength={80}
      value={name}
      onBlur={() => {
        onDone(name);
      }}
      onChange={(event) => {
        setName(event.target.value);
      }}
      onKeyDown={onKeyDown}
    />
  );
};

/**
 * The console's query tabs: pick one, drag one by its handle to reorder (or with the keyboard),
 * double-click a name to rename it, close one with its ×.
 */
export const SqlTabBar = ({
  busy,
  dispatch,
  onClose,
  onNew,
  state,
}: {
  busy: ReadonlySet<string>;
  dispatch: (action: SqlTabsAction) => void;
  onClose: (tab: SqlTab) => void;
  onNew: () => void;
  state: SqlTabs;
}) => {
  const [renaming, setRenaming] = useState<string | null>(null);
  const newHint = useHotkeyLabel(SHORTCUTS.newQueryTab.defaultHotkey);

  const tab = (each: SqlTab) => {
    if (renaming === each.id) {
      return (
        <TabName
          initial={each.name}
          onDone={(name) => {
            setRenaming(null);

            if (name !== null) {
              dispatch({ id: each.id, kind: "rename", name });
            }
          }}
        />
      );
    }

    const active = each.id === state.active;

    return (
      <div
        className={cn(
          "group/tab relative flex h-6.5 shrink-0 items-center rounded-md",
          active
            ? "bg-fill-selected text-foreground"
            : "text-subtle-foreground hover:bg-fill-hover hover:text-foreground",
        )}
      >
        <SortableItemHandle
          aria-label={`Reorder ${each.name}`}
          className="absolute inset-y-0 -left-1 z-1 flex w-3 items-center justify-center rounded-sm opacity-0 outline-none group-hover/tab:opacity-60 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <GripVerticalIcon className="size-3" />
        </SortableItemHandle>
        <TabsTrigger
          value={each.id}
          className="h-full flex-none text-inherit group-data-[variant=line]/tabs-list:hover:bg-transparent group-data-[variant=line]/tabs-list:data-active:bg-transparent"
          onDoubleClick={() => {
            setRenaming(each.id);
          }}
        >
          <span className="max-w-40 truncate">{each.name}</span>
          {busy.has(each.id) ? (
            <span className="size-1.5 rounded-full bg-primary" aria-label="Running" />
          ) : null}
        </TabsTrigger>
        <button
          type="button"
          aria-label={`Close ${each.name}`}
          className="-ml-1 mr-0.5 flex size-5 items-center justify-center rounded-sm text-subtle-foreground outline-none hover:bg-fill-strong hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={() => {
            onClose(each);
          }}
        >
          <XIcon className="size-3" />
        </button>
      </div>
    );
  };

  return (
    <div className="flex min-w-0 items-center gap-1">
      <Tabs
        value={state.active}
        onValueChange={(id: string) => {
          dispatch({ id, kind: "select" });
        }}
      >
        <Sortable
          orientation="horizontal"
          value={state.tabs.map((each) => each.id)}
          getItemValue={(id) => id}
          onValueChange={(_order, { from, to }) => {
            dispatch({ from, kind: "move", to });
          }}
        >
          <SortableContent
            render={
              <TabsList
                variant="line"
                aria-label="Query tabs"
                className="h-auto min-w-0 justify-start gap-0.5 overflow-x-auto p-0"
                onKeyDown={(event) => {
                  if (!(event.target instanceof Element && event.target.matches('[role="tab"]'))) {
                    event.preventBaseUIHandler();
                  }
                }}
              />
            }
          >
            {state.tabs.map((each) => (
              <SortableItem key={each.id} value={each.id} className="shrink-0">
                {tab(each)}
              </SortableItem>
            ))}
          </SortableContent>
        </Sortable>
      </Tabs>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="New query tab"
              disabled={state.tabs.length >= MAX_SQL_TABS}
              onClick={onNew}
            />
          }
        >
          <PlusIcon />
        </TooltipTrigger>
        <TooltipContent side="bottom">
          New query tab
          <Kbd>{newHint}</Kbd>
        </TooltipContent>
      </Tooltip>
    </div>
  );
};
