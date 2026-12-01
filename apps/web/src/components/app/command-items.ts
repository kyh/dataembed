import type { PluginActionSummary } from "@repo/contract/action/action-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { RecordSearchResult } from "@repo/contract/record/record-schema";
import type { SettingsSectionLink } from "@repo/contract/workspace/workspace-paths";
import {
  objectHref,
  pageHref,
  recordHref,
  schemaHref,
  settingsHref,
  sqlHref,
  workspacePath,
} from "@repo/contract/workspace/workspace-paths";
import { formatForDisplay } from "@tanstack/react-hotkeys";

import { SHORTCUTS } from "#/lib/shortcuts.ts";

export type CommandRun =
  | { href: `/${string}`; kind: "navigate" }
  | { action: PluginActionSummary; kind: "runAction" }
  | { kind: "showShortcuts" };

interface CommandMenuItem {
  /** Muted text after the label: a record's object, "Settings". */
  hint: string | null;
  /** An unknown name shows a box. */
  icon: string;
  /** Unique within the menu: cmdk's value for the item. */
  id: string;
  label: string;
  run: CommandRun;
}

export interface CommandMenuGroup {
  heading: "Records" | "Go to" | "Actions" | "Help";
  items: CommandMenuItem[];
}

type CommandObject = Pick<CrmObject, "icon" | "id" | "labelPlural" | "labelSingular" | "slug">;

/** A workspace plugin's page the sidebar lists. */
interface CommandPage {
  icon: string;
  id: string;
  pluginId: string;
  title: string;
}

interface ObjectRecords {
  object: CommandObject;
  records: readonly Pick<RecordSearchResult, "id" | "label">[];
}

export interface CommandSources {
  actions: readonly PluginActionSummary[];
  mayCopyTables: boolean;
  mayQuery: boolean;
  mayRunActions: boolean;
  objects: readonly CommandObject[];
  pages: readonly CommandPage[];
  /** The text typed: it narrows every group but Records, which shows only while it isn't blank. */
  query: string;
  /** For the typed text, or the text before it while the search catches up. */
  results: readonly ObjectRecords[];
  settings: readonly SettingsSectionLink[];
  slug: string;
}

const matches = (query: string, texts: readonly string[]) => {
  const haystack = texts.join("\n").toLowerCase();

  return query
    .toLowerCase()
    .split(/\s+/u)
    .every((word) => haystack.includes(word));
};

/** Records aren't filtered here: the server already searched them. */
export const buildCommandGroups = ({
  actions,
  mayCopyTables,
  mayQuery,
  mayRunActions,
  objects,
  pages,
  query,
  results,
  settings,
  slug,
}: CommandSources) => {
  const text = query.trim();

  const shown = (item: CommandMenuItem, keywords: readonly string[] = []) =>
    matches(text, [item.label, item.hint ?? "", ...keywords]);

  const records: CommandMenuItem[] =
    text === ""
      ? []
      : results.flatMap(({ object, records: found }) =>
          found.map(
            (record) =>
              ({
                hint: object.labelSingular,
                icon: object.icon,
                id: `record:${object.id}:${record.id}`,
                label: record.label,
                run: { href: recordHref(slug, object.slug, record.id), kind: "navigate" },
              }) satisfies CommandMenuItem,
          ),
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

  const schema: CommandMenuItem = {
    hint: null,
    icon: "workflow",
    id: "schema",
    label: "Schema diagram",
    run: { href: schemaHref(slug), kind: "navigate" },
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
    ...pages.flatMap((page) => {
      const item: CommandMenuItem = {
        hint: "Page",
        icon: page.icon,
        id: `page:${page.pluginId}/${page.id}`,
        label: page.title,
        run: { href: pageHref(slug, page.pluginId, page.id), kind: "navigate" },
      };

      return shown(item) ? [item] : [];
    }),
    ...(mayQuery && shown(sqlConsole, ["query"]) ? [sqlConsole] : []),
    ...(shown(schema, ["erd", "relations", "tables", "foreign keys"]) ? [schema] : []),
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

  const copyTables: CommandMenuItem = {
    hint: "Data sources",
    icon: "database",
    id: "copy-tables",
    label: "Copy tables to another data source",
    run: { href: `${settingsHref(slug, "data-sources")}?copy`, kind: "navigate" },
  };

  const copying =
    mayCopyTables && shown(copyTables, ["duplicate", "migrate", "move", "schema"])
      ? [copyTables]
      : [];

  const shortcuts: CommandMenuItem = {
    hint: formatForDisplay(SHORTCUTS.shortcuts.defaultHotkey),
    icon: "list",
    id: "shortcuts",
    label: "Keyboard shortcuts",
    run: { kind: "showShortcuts" },
  };

  const groups: CommandMenuGroup[] = [
    { heading: "Records", items: records },
    { heading: "Go to", items: goTo },
    { heading: "Actions", items: [...copying, ...runnable] },
    { heading: "Help", items: shown(shortcuts, ["hotkeys", "keys"]) ? [shortcuts] : [] },
  ];

  return groups.filter((group) => group.items.length > 0);
};
