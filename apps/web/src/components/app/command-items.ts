import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import type { RecordSearchResult } from "@repo/contract/record/record-schema";
import { recordHref } from "@repo/contract/record/record-schema";
import type { SettingsSectionLink } from "@repo/contract/workspace/workspace-paths";
import { objectHref, settingsHref, workspacePath } from "@repo/contract/workspace/workspace-paths";

/** What picking a command does. */
export type CommandRun =
  | { href: `/${string}`; kind: "navigate" }
  | { action: PluginActionInfo; kind: "runAction" }
  | { kind: "createObject" };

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
  heading: "Records" | "Go to" | "Actions" | "Create";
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
  /** What the viewer may run: plugin actions, and "New object". */
  mayRun: { actions: boolean; createObject: boolean };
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
 * object, each settings page), Actions (only when the viewer may run them) and Create ("New
 * object", only when the viewer may create objects). Every group but Records lists only what
 * matches the query (the server already searched the records); empty groups are left out.
 */
export const buildCommandGroups = ({
  actions,
  mayRun,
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

  const runnable: CommandMenuItem[] = mayRun.actions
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

  const newObject: CommandMenuItem = {
    hint: null,
    icon: "box",
    id: "create:object",
    label: "New object",
    run: { kind: "createObject" },
  };
  const create = mayRun.createObject && shown(newObject, ["create", "add"]) ? [newObject] : [];

  const groups: CommandMenuGroup[] = [
    { heading: "Records", items: records },
    { heading: "Go to", items: goTo },
    { heading: "Actions", items: runnable },
    { heading: "Create", items: create },
  ];
  return groups.filter((group) => group.items.length > 0);
};
