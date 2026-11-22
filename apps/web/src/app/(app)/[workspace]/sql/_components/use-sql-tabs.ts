"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { jsonFromText } from "@repo/contract/value/value-text";
import { readStored, writeStored } from "@repo/ui/lib/stored";
import { useState } from "react";
import { z } from "zod";

export const MAX_SQL_TABS = 20;

const tabSchema = z.object({
  dataSource: z.string().nullable(),
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  savedQueryId: z.string().nullable(),
  sql: z.string(),
  transaction: z.boolean(),
});

export type SqlTab = z.infer<typeof tabSchema>;

const tabsSchema = z
  .object({ active: z.string(), tabs: z.array(tabSchema).min(1).max(MAX_SQL_TABS) })
  .refine(({ active, tabs }) => tabs.some((tab) => tab.id === active));

export type SqlTabs = z.infer<typeof tabsSchema>;

type Opened = Partial<Pick<SqlTab, "dataSource" | "name" | "savedQueryId" | "sql">>;

type Changed = Partial<Pick<SqlTab, "dataSource" | "savedQueryId" | "sql" | "transaction">>;

export type SqlTabsAction =
  | { id: string; kind: "open"; tab: Opened }
  | { id: string; kind: "close" }
  | { id: string; kind: "select" }
  | { id: string; kind: "rename"; name: string }
  | { from: number; kind: "move"; to: number }
  | { change: Changed; id: string; kind: "change" }
  | { index: number; kind: "restore"; tab: SqlTab };

const FIRST_TAB = "first";

const blankTab = (id: string, name: string) =>
  ({
    dataSource: null,
    id,
    name,
    savedQueryId: null,
    sql: "",
    transaction: false,
  }) satisfies SqlTab;

/** What a browser shows before its tabs are read, as the server renders it. */
export const FIRST_TABS: SqlTabs = { active: FIRST_TAB, tabs: [blankTab(FIRST_TAB, "Query 1")] };

/** "Query n" with the smallest n no tab is named by. */
export const freshTabName = (tabs: readonly SqlTab[]) => {
  const taken = new Set(tabs.map((tab) => tab.name));
  let index = 1;

  while (taken.has(`Query ${index}`)) {
    index += 1;
  }

  return `Query ${index}`;
};

const isBlank = (tab: SqlTab) => tab.sql.trim() === "" && tab.savedQueryId === null;

const opened = (state: SqlTabs, id: string, tab: Opened) => {
  const same =
    tab.savedQueryId === undefined || tab.savedQueryId === null
      ? undefined
      : state.tabs.find(
          (each) => each.savedQueryId === tab.savedQueryId && each.sql === (tab.sql ?? each.sql),
        );

  if (same) {
    return { ...state, active: same.id };
  }

  const current = state.tabs.find((each) => each.id === state.active);
  const reused = current !== undefined && isBlank(current) && tab.sql !== undefined;

  if (!reused && state.tabs.length >= MAX_SQL_TABS) {
    return state;
  }

  const made = { ...blankTab(reused ? current.id : id, freshTabName(state.tabs)), ...tab };

  return {
    active: made.id,
    tabs: reused
      ? state.tabs.map((each) =>
          each.id === made.id ? { ...made, name: tab.name ?? each.name } : each,
        )
      : [...state.tabs, made],
  };
};

const closed = (state: SqlTabs, id: string) => {
  const index = state.tabs.findIndex((tab) => tab.id === id);

  if (index === -1) {
    return state;
  }

  const rest = state.tabs.toSpliced(index, 1);
  const [first] = rest;

  if (first === undefined) {
    const fresh = blankTab(`${id}:next`, "Query 1");

    return { active: fresh.id, tabs: [fresh] };
  }

  const neighbour = rest[Math.min(index, rest.length - 1)] ?? first;

  return { active: state.active === id ? neighbour.id : state.active, tabs: rest };
};

const moved = (state: SqlTabs, from: number, to: number) => {
  const tab = state.tabs[from];

  if (tab === undefined || to < 0 || to >= state.tabs.length || from === to) {
    return state;
  }

  return { ...state, tabs: state.tabs.toSpliced(from, 1).toSpliced(to, 0, tab) };
};

const withTab = (state: SqlTabs, id: string, change: (tab: SqlTab) => SqlTab) =>
  state.tabs.some((tab) => tab.id === id)
    ? { ...state, tabs: state.tabs.map((tab) => (tab.id === id ? change(tab) : tab)) }
    : state;

/**
 * The console's tabs: never none (closing the last leaves a blank one), at most `MAX_SQL_TABS`.
 * Opening text into a blank tab fills it rather than adding one; opening a saved query that a tab
 * holds unchanged selects that tab.
 */
export const nextTabs = (state: SqlTabs, action: SqlTabsAction) => {
  switch (action.kind) {
    case "open": {
      return opened(state, action.id, action.tab);
    }

    case "close": {
      return closed(state, action.id);
    }

    case "select": {
      return state.tabs.some((tab) => tab.id === action.id)
        ? { ...state, active: action.id }
        : state;
    }

    case "rename": {
      const name = action.name.trim().slice(0, 80);

      return name === "" ? state : withTab(state, action.id, (tab) => ({ ...tab, name }));
    }

    case "move": {
      return moved(state, action.from, action.to);
    }

    case "change": {
      return withTab(state, action.id, (tab) => ({ ...tab, ...action.change }));
    }

    case "restore": {
      if (state.tabs.length >= MAX_SQL_TABS || state.tabs.some((tab) => tab.id === action.tab.id)) {
        return state;
      }

      const index = Math.min(Math.max(0, action.index), state.tabs.length);

      return { active: action.tab.id, tabs: state.tabs.toSpliced(index, 0, action.tab) };
    }

    default: {
      return action satisfies never;
    }
  }
};

const tabsKey = (workspace: string) => `dataembed:sql-tabs:${workspace}`;

const readTabs = (key: string) =>
  tabsSchema.catch(FIRST_TABS).parse(jsonFromText(readStored(key) ?? ""));

/**
 * The console's tabs, each tab's SQL, source and toggle with them, kept in this browser per
 * workspace like the draft was. Not a lazy initial state: what renders hangs on the text, and
 * React doesn't fix an attribute it hydrated wrong. So it's the first blank tab until hydrated, as
 * on the server, then read from storage until the person changes them.
 */
export const useSqlTabs = (workspace: string) => {
  const key = tabsKey(workspace);
  const hydrated = useIsHydrated();
  const [changed, setChanged] = useState<SqlTabs | null>(null);
  const state = changed ?? (hydrated ? readTabs(key) : FIRST_TABS);

  const dispatch = (action: SqlTabsAction) => {
    const next = nextTabs(changed ?? readTabs(key), action);
    setChanged(next);
    writeStored(key, JSON.stringify(next));

    return next;
  };

  return { dispatch, state };
};
