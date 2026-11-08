/**
 * Test-only: declared sections of the three surfaces, as the service reads them from the plugin
 * registry, and an options parser like the service's (a fields section takes a list of
 * attributes), for the pure layout tests.
 */
import { z } from "zod";

import type { SlotId } from "../plugin/slots";
import { isWorkspacePluginId } from "../plugin/workspace-plugin-schema";
import type { ContributionState, LayoutContributionInfo, LayoutDoc } from "./layout-schema";
import type { OptionsParser } from "./resolve-layout";
import { UNPLACED_ORDER } from "./resolve-layout";

interface SectionSpec {
  /** Its default order; null: offered, not placed. */
  order: number | null;
  rank?: number;
  slot: SlotId;
  state?: ContributionState;
  title: string;
}

export const section = (id: string, spec: SectionSpec): LayoutContributionInfo => {
  const [pluginId = ""] = id.split("/");
  return {
    default: { order: spec.order ?? UNPLACED_ORDER, placed: spec.order !== null, slot: spec.slot },
    description: null,
    icon: "list",
    id,
    optionsSchema: null,
    plugin: isWorkspacePluginId(pluginId)
      ? { audience: "me", id: pluginId, name: pluginId, origin: "workspace" }
      : { id: pluginId, name: pluginId, origin: "bundled", tier: "core" },
    rank: spec.rank ?? 2,
    state: spec.state ?? "available",
    title: spec.title,
  };
};

export const FIELDS = "core-record/fields";
export const RELATED = "core-record/related";
export const ACTIVITY = "core-record/activity";
export const EVIDENCE = "ai-enrich/evidence";

/** A record page: Fields then Related in the aside, Activity as the one tab, Evidence offered. */
export const RECORD_SECTIONS = [
  section(ACTIVITY, { order: 10, slot: "record.tabs", title: "Activity" }),
  section(RELATED, { order: 20, slot: "record.aside", title: "Related records" }),
  section(FIELDS, { order: 10, slot: "record.aside", title: "Fields" }),
  section(EVIDENCE, { order: null, rank: 10, slot: "record.tabs", title: "AI evidence" }),
];

export const NAV_HOME = "core-nav/home";
export const NAV_OBJECTS = "core-nav/objects";
export const NAV_SETTINGS = "core-nav/settings";
export const DOCK = "copilot/dock";

/** The shell: the sidebar's three sections and the copilot's dock. */
export const SHELL_SECTIONS = [
  section(NAV_HOME, { order: 10, rank: 4, slot: "shell.sidebar", title: "Home" }),
  section(NAV_OBJECTS, { order: 20, rank: 4, slot: "shell.sidebar", title: "Objects" }),
  section(NAV_SETTINGS, { order: 30, rank: 4, slot: "shell.sidebar", title: "Settings" }),
  section(DOCK, { order: 10, rank: 9, slot: "shell.aside", title: "Copilot" }),
];

const fieldsOptions = z.strictObject({ attributes: z.array(z.string()).default([]) });

/** Fields takes `{ attributes: string[] }` (default every one: `[]`); the others take nothing. */
export const parseOptions: OptionsParser = (id, options) => {
  if (id !== FIELDS) {
    return { ok: true, options: {} };
  }
  const parsed = fieldsOptions.safeParse(options ?? {});
  return parsed.success
    ? { ok: true, options: parsed.data }
    : { message: "attributes is a list of attribute ids", ok: false };
};

export const doc = (partial: Partial<LayoutDoc> = {}): LayoutDoc => ({
  items: partial.items ?? {},
  order: partial.order ?? {},
});
