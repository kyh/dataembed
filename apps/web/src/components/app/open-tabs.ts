"use client";

import { jsonFromText } from "@repo/contract/value/value-text";
import { useStored } from "@repo/ui/hooks/use-stored";
import { storedValue } from "@repo/ui/lib/stored";
import { z } from "zod";

const openTabSchema = z.object({
  href: z.string(),
  icon: z.string().optional(),
  id: z.string(),
  title: z.string(),
});

/**
 * A page kept open in the tab strip: `id` is the path it stands for, `href` where it was left,
 * `icon` its glyph before the title.
 */
export type OpenTab = z.infer<typeof openTabSchema>;

const NO_TABS: readonly OpenTab[] = [];

const openTabsOf = storedValue({
  keyOf: (workspace: string) => `dataembed:tabs:${workspace}`,
  onServer: NO_TABS,
  parse: (text) =>
    z
      .array(openTabSchema)
      .readonly()
      .catch(NO_TABS)
      .parse(jsonFromText(text ?? "")),
  scope: "browser",
  text: (tabs) => JSON.stringify(tabs),
});

/** Opens the page's tab, or brings its tab up to date: where it was left, and its title. */
export const openTab = (workspace: string, tab: OpenTab) => {
  openTabsOf(workspace).update((tabs) => {
    const known = tabs.find((candidate) => candidate.id === tab.id);

    if (!known) {
      return [...tabs, tab];
    }

    return known.href === tab.href && known.title === tab.title && known.icon === tab.icon
      ? tabs
      : tabs.map((candidate) => (candidate.id === tab.id ? tab : candidate));
  });
};

/** Closes a tab, and says which tab takes its place: the one after it, else the one before. */
export const closeTab = (workspace: string, id: string) => {
  const stored = openTabsOf(workspace);
  const tabs = stored.get();
  const index = tabs.findIndex((tab) => tab.id === id);
  const rest = tabs.filter((tab) => tab.id !== id);
  stored.update(() => rest);

  return rest[index] ?? rest[index - 1] ?? null;
};

/**
 * The tab the page at `pathname` belongs to: its own, else the nearest tab it sits below (a
 * record's sheet over its object, a settings page), never the workspace's root for a page under it.
 */
export const activeTabOf = (tabs: readonly OpenTab[], pathname: string) =>
  tabs.find((tab) => tab.id === pathname) ??
  tabs
    .filter((tab) => tab.id.split("/").length > 2 && pathname.startsWith(`${tab.id}/`))
    .toSorted((a, b) => b.id.length - a.id.length)[0] ??
  null;

/** None while the server renders and the page hydrates, then this browser's own. */
export const useOpenTabs = (workspace: string) => useStored(openTabsOf(workspace));
