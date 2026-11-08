"use client";

import { createContext, use, useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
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
import { useDebouncedValue } from "@repo/ui/hooks/use-debounced-value";

import { isListed } from "@repo/contract/object/object-schema";
import { SETTINGS_SECTIONS } from "@repo/contract/workspace/workspace-paths";
import { useMayCallOnceKnown } from "@repo/plugin-sdk/app";
import { useActionRunner } from "@/components/plugins/action-runner";
import { orpc } from "@/orpc/client";

import { buildCommandGroups } from "./command-items";
import type { CommandRun, ObjectRecords } from "./command-items";
import { useWorkspaceSlug } from "./workspace-provider";

/** The record search runs over this many objects (the first with record pages, in list order). */
const SEARCHED_OBJECTS = 8;
/** And lists this many of each one's best matches. */
const RECORDS_PER_OBJECT = 5;

interface CommandMenuState {
  open: boolean;
  setOpen: (open: boolean) => void;
}

const CommandMenuContext = createContext<CommandMenuState | null>(null);

const useCommandMenuState = () => {
  const state = use(CommandMenuContext);
  if (!state) {
    throw new Error("The command menu renders only inside CommandMenuProvider.");
  }
  return state;
};

/** Whether the command menu is open. ⌘K / Ctrl+K opens and closes it from anywhere in the app. */
export const CommandMenuProvider = ({ children }: { children: ReactNode }) => {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey) && !event.altKey) {
        event.preventDefault();
        setOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const state = useMemo(() => ({ open, setOpen }), [open]);
  return <CommandMenuContext value={state}>{children}</CommandMenuContext>;
};

/** Opens the command menu (the sidebar's Search button, the mobile header's); stable. */
export const useOpenCommandMenu = (): (() => void) => {
  const { setOpen } = useCommandMenuState();
  return useCallback(() => setOpen(true), [setOpen]);
};

/**
 * The menu's body, mounted only while it is open (and afresh at each opening): the record
 * search, the actions and the role are read then, and the typed text starts blank.
 */
const CommandMenuBody = ({ onPick }: { onPick: (run: CommandRun) => void }) => {
  const slug = useWorkspaceSlug();
  const [query, setQuery] = useState("");
  const text = query.trim();
  const searched = useDebouncedValue(text, 200);
  const mayRunActions = useMayCallOnceKnown(["plugins", "runAction"]);
  const mayQuery = useMayCallOnceKnown(["sql", "query"]);
  const objects = useQuery(orpc.objects.list.queryOptions({ input: { workspace: slug } }));
  const actions = useQuery(
    orpc.plugins.listActions.queryOptions({ enabled: mayRunActions, input: { workspace: slug } }),
  );

  // Like the sidebar, the menu leaves out tables an admin hid and tables gone from their database.
  const listed = (objects.data?.objects ?? []).filter(isListed);
  // Objects without a key have no record pages, so their records aren't offered.
  const searchable = listed
    .filter((object) => object.primaryKey !== null)
    .slice(0, SEARCHED_OBJECTS);
  const searches = useQueries({
    queries: searchable.map((object) =>
      orpc.records.search.queryOptions({
        enabled: searched !== "",
        input: { limit: RECORDS_PER_OBJECT, object: object.id, query: searched, workspace: slug },
        placeholderData: keepPreviousData,
      }),
    ),
  });
  // A search that failed leaves its object's records out.
  const results = searchable.flatMap((object, index): ObjectRecords[] => {
    const search = searches[index];
    return search?.data && !search.isError ? [{ object, records: search.data.results }] : [];
  });
  // The records shown don't answer the typed text yet; a search pending 400 ms is slow, and only
  // then shows the loading row (each keystroke restarts the wait).
  const searching =
    text !== "" && (searched !== text || searches.some((search) => search.isFetching));
  const pending = searching ? text : null;
  const pendingAWhile = useDebouncedValue(pending, 400);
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

/**
 * The command menu (⌘K), host chrome: go to a record or a page, or run a workspace action.
 * Picking an item closes the menu first; an action that takes input then opens its form.
 */
export const CommandMenu = () => {
  const { open, setOpen } = useCommandMenuState();
  const router = useRouter();
  const runner = useActionRunner(null);
  // Each opening starts a fresh body (blank text, first item selected), even one that comes
  // while the last closing is still animating and the popup hasn't unmounted.
  const [opening, setOpening] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setOpening((count) => count + 1);
    }
  }

  const pick = (run: CommandRun) => {
    setOpen(false);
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
        onOpenChange={setOpen}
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
