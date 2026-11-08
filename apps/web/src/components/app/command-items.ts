import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import type { RecordSearchResult } from "@repo/contract/record/record-schema";
import { recordHref } from "@repo/contract/record/record-schema";
import type { SettingsSectionLink } from "@repo/contract/workspace/workspace-paths";
import {
  objectHref,
  settingsHref,
  sqlHref,
  workspacePath,
} from "@repo/contract/workspace/workspace-paths";

/** What picking a command does. */
export type CommandRun =
  | { href: `/${string}`; kind: "navigate" }
  | { action: PluginActionInfo; kind: "runAction" };

/** One command the menu lists. */
export interface CommandMenuItem {
  /** Muted text after the label: a record's object, "Settings". */
  hint: string | null;
  /** An icon name (an object's or an action's stored one; an unknown name shows a box). */
  icon: string;
  /** Unique within the menu: cmdk's value for the item. */
  id: string;
  label: string;
  run: CommandRun;
}

export interface CommandMenuGroup {
  heading: "Records" | "Go to" | "Actions";
  items: CommandMenuItem[];
}

export type CommandObject = Pick<
  CrmObject,
  "icon" | "id" | "labelPlural" | "labelSingular" | "slug"
>;

/** One object's answer to the record search. */
export interface ObjectRecords {
  object: CommandObject;
  records: readonly RecordSearchResult[];
}

export interface CommandSources {
  /** The workspace-wide plugin actions (`plugins.listActions` without an object). */
  actions: readonly PluginActionInfo[];
  /** Whether the viewer may query the data sources (the SQL console). */
  mayQuery: boolean;
  /** Whether the viewer may run plugin actions. */
  mayRunActions: boolean;
  /** The workspace's objects, in `objects.list` order. */
  objects: readonly CommandObject[];
  /** The text typed: it narrows every group but Records, which shows only while it isn't blank. */
  query: string;
  /** The record search's answers, an object's at a time, for the typed text (or the text before it). */
  results: readonly ObjectRecords[];
  settings: readonly SettingsSectionLink[];
  slug: string;
}

/** Whether every word of `query` occurs in `texts`, ignoring case (a blank query matches all). */
const matches = (query: string, texts: readonly string[]) => {
  const haystack = texts.join("\n").toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/u)
    .every((word) => haystack.includes(word));
};

/**
 * The command menu's groups, in order: Records (only for a non-blank query), Go to (home, each
 * object, the SQL console when the viewer may query, each settings page) and Actions (only when
 * the viewer may run them). Every group but Records lists only what matches the query (the server
 * already searched the records); empty groups are left out.
 */
export const buildCommandGroups = ({
  actions,
  mayQuery,
  mayRunActions,
  objects,
  query,
  results,
  settings,
  slug,
}: CommandSources): CommandMenuGroup[] => {
  const text = query.trim();
  const shown = (item: CommandMenuItem, keywords: readonly string[] = []) =>
    matches(text, [item.label, item.hint ?? "", ...keywords]);

  const records: CommandMenuItem[] =
    text === ""
      ? []
      : results.flatMap(({ object, records: found }) =>
          found.map((record): CommandMenuItem => ({
            hint: object.labelSingular,
            icon: object.icon,
            id: `record:${object.id}:${record.id}`,
            label: record.label,
            run: { href: recordHref(slug, object.slug, record.id), kind: "navigate" },
          })),
        );

  const home: CommandMenuItem = {
    hint: null,
    icon: "house",
    id: "home",
    label: "Home",
    run: { href: workspacePath(slug), kind: "navigate" },
  };
  const sqlConsole: CommandMenuItem = {
    hint: null,
    icon: "square-terminal",
    id: "sql",
    label: "SQL console",
    run: { href: sqlHref(slug), kind: "navigate" },
  };
  const goTo: CommandMenuItem[] = [
    ...(shown(home) ? [home] : []),
    ...objects.flatMap((object) => {
      const item: CommandMenuItem = {
        hint: null,
        icon: object.icon,
        id: `object:${object.id}`,
        label: object.labelPlural,
        run: { href: objectHref(slug, object.slug), kind: "navigate" },
      };
      return shown(item, [object.labelSingular, object.slug]) ? [item] : [];
    }),
    ...(mayQuery && shown(sqlConsole, ["query"]) ? [sqlConsole] : []),
    ...settings.flatMap((section) => {
      const item: CommandMenuItem = {
        hint: "Settings",
        icon: section.icon,
        id: `settings:${section.section}`,
        label: section.label,
        run: { href: settingsHref(slug, section.section), kind: "navigate" },
      };
      return shown(item) ? [item] : [];
    }),
  ];

  const runnable: CommandMenuItem[] = mayRunActions
    ? actions.flatMap((action) => {
        const item: CommandMenuItem = {
          hint: null,
          icon: action.icon,
          id: `action:${action.pluginId}/${action.id}`,
          label: action.title,
          run: { action, kind: "runAction" },
        };
        return shown(item, [action.description]) ? [item] : [];
      })
    : [];

  const groups: CommandMenuGroup[] = [
    { heading: "Records", items: records },
    { heading: "Go to", items: goTo },
    { heading: "Actions", items: runnable },
  ];
  return groups.filter((group) => group.items.length > 0);
};
