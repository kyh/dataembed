"use client";

import { createContext, use, useCallback, useMemo, useReducer, useState } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useHotkey } from "@tanstack/react-hotkeys";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandLoading,
  CommandShortcut,
} from "@repo/ui/components/command";
import { DialogClose } from "@repo/ui/components/dialog";
import { Icon } from "@repo/ui/components/icon";
import { Spinner } from "@repo/ui/components/spinner";

import { isListed } from "@repo/contract/object/object-schema";
import { SETTINGS_SECTIONS } from "@repo/contract/workspace/workspace-paths";
import { useMayCallOnceKnown } from "@repo/plugin-sdk/app";
import { useActionRunner } from "@/components/plugins/action-runner";
import { SHORTCUTS } from "@/lib/shortcuts";
import { orpc } from "@/orpc/client";

import { buildCommandGroups } from "./command-items";
import type { CommandRun, ObjectRecords } from "./command-items";
import { useWorkspaceSlug } from "./workspace-provider";

/** The record search lists this many of each object's best matches. */
const RECORDS_PER_OBJECT = 5;

interface CommandMenuState {
  open: boolean;
  /**
   * How many times it has opened. Each opening starts a fresh body (blank text, first item
   * selected), even one that comes while the last closing is still animating and the popup
   * hasn't unmounted.
   */
  opening: number;
}

type CommandMenuAction = "close" | "open" | "toggle";

const CLOSED: CommandMenuState = { open: false, opening: 0 };

const afterAction = (state: CommandMenuState, action: CommandMenuAction): CommandMenuState => {
  switch (action) {
    case "open": {
      return state.open ? state : { open: true, opening: state.opening + 1 };
    }
    case "close": {
      return state.open ? { ...state, open: false } : state;
    }
    case "toggle": {
      return afterAction(state, state.open ? "close" : "open");
    }
    default: {
      return action satisfies never;
    }
  }
};

type CommandMenuControl = CommandMenuState & { dispatch: (action: CommandMenuAction) => void };

const CommandMenuContext = createContext<CommandMenuControl | null>(null);

const useCommandMenuControl = () => {
  const control = use(CommandMenuContext);
  if (!control) {
    throw new Error("The command menu renders only inside CommandMenuProvider.");
  }
  return control;
};

export const CommandMenuProvider = ({ children }: { children: ReactNode }) => {
  const [state, dispatch] = useReducer(afterAction, CLOSED);
  useHotkey(SHORTCUTS.commandMenu, () => dispatch("toggle"));
  const control = useMemo(() => ({ ...state, dispatch }), [state]);
  return <CommandMenuContext value={control}>{children}</CommandMenuContext>;
};

export const useOpenCommandMenu = (): (() => void) => {
  const { dispatch } = useCommandMenuControl();
  return useCallback(() => dispatch("open"), [dispatch]);
};

/** Mounted afresh at each opening, so reads happen then and the typed text starts blank. */
const CommandMenuBody = ({ onPick }: { onPick: (run: CommandRun) => void }) => {
  const slug = useWorkspaceSlug();
  const [query, setQuery] = useState("");
  const text = query.trim();
  const [searched] = useDebouncedValue(text, { wait: 200 });
  const mayRunActions = useMayCallOnceKnown(["plugins", "runAction"]);
  const mayQuery = useMayCallOnceKnown(["sql", "query"]);
  const objects = useQuery(orpc.objects.list.queryOptions({ input: { workspace: slug } }));
  const actions = useQuery(
    orpc.plugins.listActions.queryOptions({ enabled: mayRunActions, input: { workspace: slug } }),
  );

  // Like the sidebar, the menu leaves out tables an admin hid and tables gone from their database.
  const listed = (objects.data?.objects ?? []).filter(isListed);
  // With no object named, the search picks the listed objects with record pages itself.
  const search = useQuery(
    orpc.records.search.queryOptions({
      enabled: searched !== "",
      input: { limit: RECORDS_PER_OBJECT, query: searched, workspace: slug },
      placeholderData: keepPreviousData,
    }),
  );
  // The server already leaves out an object whose search failed; a failed call leaves out them all.
  const found = search.data && !search.isError ? search.data.results : [];
  const results = listed.flatMap((object): ObjectRecords[] => {
    const records = found.filter((record) => record.object === object.slug);
    return records.length > 0 ? [{ object, records }] : [];
  });
  // The records shown don't answer the typed text yet; a search pending 400 ms is slow, and only
  // then shows the loading row (each keystroke restarts the wait).
  const searching = text !== "" && (searched !== text || search.isFetching);
  const pending = searching ? text : null;
  const [pendingAWhile] = useDebouncedValue(pending, { wait: 400 });
  const slow = pending !== null && pendingAWhile === pending;

  const groups = buildCommandGroups({
    actions: actions.data?.actions ?? [],
    mayQuery,
    mayRunActions,
    objects: listed,
    query,
    results,
    settings: SETTINGS_SECTIONS,
    slug,
  });

  // Whenever the first item changes (the text changed, records came in above), it is the one
  // selected, so Enter picks what heads the list; moving the selection otherwise stays put.
  const first = groups[0]?.items[0]?.id ?? "";
  const [selected, setSelected] = useState(first);
  const [shownFirst, setShownFirst] = useState(first);
  if (first !== shownFirst) {
    setShownFirst(first);
    setSelected(first);
  }

  return (
    <Command
      shouldFilter={false}
      value={selected}
      onValueChange={setSelected}
      className="max-sm:rounded-none!"
    >
      <div className="flex items-center gap-1 pr-1 sm:pr-0">
        <div className="min-w-0 flex-1">
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder="Search records, pages and actions…"
          />
        </div>
        <DialogClose render={<Button variant="ghost" size="sm" className="mt-1 sm:hidden" />}>
          Close
        </DialogClose>
      </div>
      <CommandList className="max-sm:max-h-none max-sm:flex-1 sm:max-h-96">
        {slow ? (
          <CommandLoading label="Searching records">
            <Spinner />
            Searching records…
          </CommandLoading>
        ) : null}
        {searching ? null : <CommandEmpty>Nothing found</CommandEmpty>}
        {groups.map((group) => (
          <CommandGroup key={group.heading} heading={group.heading}>
            {group.items.map((item) => (
              <CommandItem key={item.id} value={item.id} onSelect={() => onPick(item.run)}>
                <Icon name={item.icon} />
                <span className="truncate">{item.label}</span>
                {item.hint ? (
                  <CommandShortcut className="tracking-normal">{item.hint}</CommandShortcut>
                ) : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
};

/** Picking an item closes the menu first; an action that takes input then opens its form. */
export const CommandMenu = () => {
  const { dispatch, open, opening } = useCommandMenuControl();
  const router = useRouter();
  const runner = useActionRunner(null);

  const pick = (run: CommandRun) => {
    dispatch("close");
    if (run.kind === "navigate") {
      router.push(run.href);
    } else {
      runner.run(run.action, {});
    }
  };

  return (
    <>
      <CommandDialog
        open={open}
        onOpenChange={(next) => dispatch(next ? "open" : "close")}
        title="Command menu"
        description="Go to a page, find a record or run an action"
        className="sm:max-w-lg max-sm:inset-0 max-sm:h-dvh max-sm:max-w-none max-sm:translate-x-0 max-sm:rounded-none!"
      >
        <CommandMenuBody key={opening} onPick={pick} />
      </CommandDialog>
      {runner.dialog}
    </>
  );
};
