"use client";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";
import { isListedPage } from "@repo/contract/plugin/workspace-plugin-schema";
import { SETTINGS_SECTIONS } from "@repo/contract/workspace/workspace-paths";
import { useMayCallOnceKnown } from "@repo/plugin-sdk/app";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { joinReads, readStateOf } from "@repo/plugin-sdk/read-state";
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
import { Kbd } from "@repo/ui/components/kbd";
import { Spinner } from "@repo/ui/components/spinner";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { useHotkey } from "@tanstack/react-hotkeys";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, use, useCallback, useMemo, useReducer, useState } from "react";
import type { ReactNode } from "react";

import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { SHORTCUTS } from "#/lib/shortcuts.ts";
import { orpc } from "#/orpc/client.ts";
import { useActionRunner } from "#/plugin-host/action-runner.tsx";

import { buildCommandGroups } from "./command-items.ts";
import type { CommandRun } from "./command-items.ts";
import { useKeyboardShortcuts } from "./keyboard-shortcuts.tsx";
import { useWorkspaceSlug } from "./workspace-slug.ts";

const RECORDS_PER_OBJECT = 5;

interface CommandMenuState {
  open: boolean;
  opening: number;
}

type CommandMenuAction = "close" | "open" | "toggle";

const CLOSED: CommandMenuState = { open: false, opening: 0 };

const afterAction = (state: CommandMenuState, action: CommandMenuAction) => {
  switch (action) {
    case "open": {
      return (
        state.open ? state : { open: true, opening: state.opening + 1 }
      ) satisfies CommandMenuState;
    }

    case "close": {
      return (state.open ? { ...state, open: false } : state) satisfies CommandMenuState;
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
  useHotkey(SHORTCUTS.commandMenu, () => {
    dispatch("toggle");
  });
  const control = useMemo(() => ({ ...state, dispatch }), [state]);

  return <CommandMenuContext value={control}>{children}</CommandMenuContext>;
};

export const useOpenCommandMenu = () => {
  const { dispatch } = useCommandMenuControl();

  return useCallback(() => {
    dispatch("open");
  }, [dispatch]);
};

const SearchOutcome = ({
  listed,
  objects,
  read,
}: {
  listed: readonly CrmObject[];
  objects: ReadState<unknown>;
  read: ReadState<{ skipped?: string[] }> | null;
}) => {
  const refused = read ?? objects;

  if (refused.kind === "failed" || refused.kind === "unavailable") {
    return (
      <div className="px-3 py-2">
        <ReadFallback read={refused} />
      </div>
    );
  }

  const skipped = (read?.kind === "ready" ? (read.data.skipped ?? []) : []).map(
    (slug) => listed.find((object) => object.slug === slug)?.labelPlural ?? slug,
  );

  return (
    <>
      <CommandEmpty>Nothing found</CommandEmpty>
      {skipped.length > 0 ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          Couldn&apos;t search {new Intl.ListFormat("en", { type: "conjunction" }).format(skipped)}.
        </p>
      ) : null}
    </>
  );
};

const listedObjectsOf = (objects: ReadState<{ objects: readonly CrmObject[] }>) =>
  objects.kind === "ready" ? objects.data.objects.filter(isListed) : [];

const CommandMenuBody = ({ onPick }: { onPick: (run: CommandRun) => void }) => {
  const slug = useWorkspaceSlug();
  const [query, setQuery] = useState("");
  const text = query.trim();
  const [searched] = useDebouncedValue(text, { wait: 200 });
  const mayRunActions = useMayCallOnceKnown(["actions", "run"]);
  const mayQuery = useMayCallOnceKnown(["sql", "query"]);
  const mayCopyTables = useMayCallOnceKnown(["tableCopies", "create"]);

  const objects = readStateOf(
    useQuery(orpc.objects.list.queryOptions({ input: { workspace: slug } })),
  );

  const actions = useQuery(
    orpc.actions.list.queryOptions({ enabled: mayRunActions, input: { workspace: slug } }),
  );

  const listed = listedObjectsOf(objects);
  const plugins = useQuery(orpc.plugins.list.queryOptions({ input: { workspace: slug } }));

  const pages = (plugins.data?.plugins ?? []).flatMap((plugin) =>
    plugin.origin === "workspace"
      ? plugin.pages
          .filter(isListedPage)
          .map(({ icon, id, title }) => ({ icon, id, pluginId: plugin.id, title }))
      : [],
  );

  const search = useQuery(
    orpc.records.search.queryOptions({
      enabled: searched !== "",
      input: { limit: RECORDS_PER_OBJECT, query: searched, workspace: slug },
      placeholderData: keepPreviousData,
    }),
  );

  const read =
    searched === ""
      ? null
      : joinReads(objects, readStateOf(search), (_objects, answer) => ({
          data: answer,
          kind: "ready" as const,
        }));

  const found = read?.kind === "ready" ? read.data.results : [];

  const results = listed.flatMap((object) => {
    const records = found.filter((record) => record.object === object.slug);

    return records.length > 0 ? [{ object, records }] : [];
  });

  const searching =
    text !== "" && (searched !== text || search.isFetching || read?.kind === "loading");

  const pending = searching ? text : null;
  const [pendingAWhile] = useDebouncedValue(pending, { wait: 400 });
  const slow = pending !== null && pendingAWhile === pending;

  const groups = buildCommandGroups({
    actions: actions.data?.actions ?? [],
    mayCopyTables,
    mayQuery,
    mayRunActions,
    objects: listed,
    pages,
    query,
    results,
    settings: SETTINGS_SECTIONS,
    shortcutsHint: useHotkeyLabel(SHORTCUTS.shortcuts.defaultHotkey),
    slug,
  });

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
      <CommandList className="pb-6 [mask-image:linear-gradient(to_bottom,black_calc(100%-1.75rem),transparent)] max-sm:max-h-none max-sm:flex-1 sm:max-h-96">
        {slow ? (
          <CommandLoading label="Searching records">
            <Spinner />
            Searching records…
          </CommandLoading>
        ) : null}
        {searching ? null : <SearchOutcome listed={listed} objects={objects} read={read} />}
        {groups.map((group) => (
          <CommandGroup key={group.heading} heading={group.heading}>
            {group.items.map((item) => (
              <CommandItem
                key={item.id}
                value={item.id}
                onSelect={() => {
                  onPick(item.run);
                }}
              >
                <Icon name={item.icon} />
                <span className="truncate">{item.label}</span>
                {item.hint !== null && item.hint !== "" ? (
                  <CommandShortcut className="tracking-normal">{item.hint}</CommandShortcut>
                ) : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
      <div className="flex h-9 shrink-0 items-center gap-3.5 border-t px-3.5 text-xs text-subtle-foreground max-sm:hidden">
        <span className="flex items-center gap-1">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd>
          <span className="ms-0.5">move</span>
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>↵</Kbd>
          open
        </span>
        <span className="ms-auto flex items-center gap-1.5">
          <Kbd>esc</Kbd>
          close
        </span>
      </div>
    </Command>
  );
};

/**
 * Picking an item closes the menu first; an action that takes input then opens its form, and
 * Keyboard shortcuts its list (also `?`).
 */
export const CommandMenu = () => {
  const { dispatch, open, opening } = useCommandMenuControl();
  const router = useRouter();
  const runner = useActionRunner(null);
  const shortcuts = useKeyboardShortcuts();

  const pick = (run: CommandRun) => {
    dispatch("close");

    switch (run.kind) {
      case "navigate": {
        router.push(run.href);
        break;
      }

      case "runAction": {
        runner.run(run.action, {});
        break;
      }

      case "showShortcuts": {
        shortcuts.show();
        break;
      }

      default: {
        run satisfies never;
      }
    }
  };

  return (
    <>
      <CommandDialog
        open={open}
        onOpenChange={(next) => {
          dispatch(next ? "open" : "close");
        }}
        title="Command menu"
        description="Go to a page, find a record or run an action"
        className="sm:max-w-lg max-sm:inset-0 max-sm:h-dvh max-sm:max-w-none max-sm:translate-x-0 max-sm:rounded-none!"
      >
        <CommandMenuBody key={opening} onPick={pick} />
      </CommandDialog>
      {runner.dialog}
      {shortcuts.dialog}
    </>
  );
};
