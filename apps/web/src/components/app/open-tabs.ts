"use client";

import { readStored, writeStored } from "@repo/ui/lib/stored";
import { createAtom } from "@tanstack/react-store";
import { useSyncExternalStore } from "react";
import { z } from "zod";

const openTabSchema = z.object({ href: z.string(), id: z.string(), title: z.string() });

/** A page kept open in the title bar: `id` is the path it stands for, `href` where it was left. */
export type OpenTab = z.infer<typeof openTabSchema>;

const NO_TABS: readonly OpenTab[] = [];

const keyOf = (workspace: string) => `dataembed:tabs:${workspace}`;

const storedTabs = (workspace: string) => {
  try {
    const parsed = z
      .array(openTabSchema)
      .safeParse(JSON.parse(readStored(keyOf(workspace)) ?? "[]"));

    return parsed.success ? parsed.data : NO_TABS;
  } catch {
    return NO_TABS;
  }
};

const atoms = new Map<string, ReturnType<typeof createAtom<readonly OpenTab[]>>>();

const atomOf = (workspace: string) => {
  const known = atoms.get(workspace);

  if (known) {
    return known;
  }

  const made = createAtom(storedTabs(workspace));
  atoms.set(workspace, made);

  return made;
};

const save = (workspace: string, tabs: readonly OpenTab[]) => {
  atomOf(workspace).set(tabs);
  writeStored(keyOf(workspace), JSON.stringify(tabs));
};

/** Opens the page's tab, or brings its tab up to date: where it was left, and its title. */
export const openTab = (workspace: string, tab: OpenTab) => {
  const tabs = atomOf(workspace).get();
  const known = tabs.find((candidate) => candidate.id === tab.id);

  if (!known) {
    save(workspace, [...tabs, tab]);

    return;
  }

  if (known.href !== tab.href || known.title !== tab.title) {
    save(
      workspace,
      tabs.map((candidate) => (candidate.id === tab.id ? tab : candidate)),
    );
  }
};

/** Closes a tab, and says which tab takes its place: the one after it, else the one before. */
export const closeTab = (workspace: string, id: string) => {
  const tabs = atomOf(workspace).get();
  const index = tabs.findIndex((tab) => tab.id === id);
  const rest = tabs.filter((tab) => tab.id !== id);
  save(workspace, rest);

  return rest[index] ?? rest[index - 1] ?? null;
};

/** None while the server renders and the page hydrates, then this browser's own. */
export const useOpenTabs = (workspace: string) => {
  const atom = atomOf(workspace);

  return useSyncExternalStore(
    (onChange) => atom.subscribe(onChange).unsubscribe,
    () => atom.get(),
    () => NO_TABS,
  );
};
