import { z } from "zod";

import type { PlaceId } from "../plugin/places.ts";
import type { ContributionState } from "../plugin/when.ts";
import { isWorkspacePluginId } from "../plugin/workspace-plugin-schema.ts";
import type { LayoutContributionSummary, LayoutDoc } from "./layout-schema.ts";
import type { OptionsParser } from "./resolve-layout.ts";
import { UNPLACED_ORDER } from "./resolve-layout.ts";

interface SectionSpec {
  /** Null: offered, not placed. */
  order: number | null;
  rank?: number;
  place: PlaceId;
  state?: ContributionState;
  title: string;
}

export const section = (id: string, spec: SectionSpec) => {
  const [pluginId = ""] = id.split("/");

  return {
    default: {
      order: spec.order ?? UNPLACED_ORDER,
      placed: spec.order !== null,
      place: spec.place,
    },
    description: null,
    icon: "list",
    id,
    optionsSchema: null,
    plugin: isWorkspacePluginId(pluginId)
      ? { id: pluginId, name: pluginId, origin: "workspace" }
      : { id: pluginId, name: pluginId, origin: "bundled", tier: "core" },
    rank: spec.rank ?? 2,
    state: spec.state ?? "available",
    title: spec.title,
  } satisfies LayoutContributionSummary;
};

export const FIELDS = "core-record/fields";
export const RELATED = "core-record/related";
export const ACTIVITY = "core-record/activity";
export const NOTES = "example/notes";

export const RECORD_SECTIONS = [
  section(ACTIVITY, { order: 10, place: "record.tabs", title: "Activity" }),
  section(RELATED, { order: 20, place: "record.side", title: "Related records" }),
  section(FIELDS, { order: 10, place: "record.side", title: "Fields" }),
  section(NOTES, { order: null, rank: 10, place: "record.tabs", title: "Notes" }),
];

export const NAV_HOME = "core-nav/home";
export const NAV_OBJECTS = "core-nav/objects";
export const NAV_SETTINGS = "core-nav/settings";
export const DOCK = "copilot/dock";

export const SHELL_SECTIONS = [
  section(NAV_HOME, { order: 10, rank: 4, place: "sidebar", title: "Home" }),
  section(NAV_OBJECTS, { order: 20, rank: 4, place: "sidebar", title: "Objects" }),
  section(NAV_SETTINGS, { order: 30, rank: 4, place: "sidebar", title: "Settings" }),
  section(DOCK, { order: 10, rank: 9, place: "beside", title: "Copilot" }),
];

const fieldsOptions = z.strictObject({ fields: z.array(z.string()).default([]) });

/** Fields takes `{ fields: string[] }` (default every one: `[]`); the others take nothing. */
export const parseOptions: OptionsParser = (id, options) => {
  if (id !== FIELDS) {
    return { ok: true, options: {} };
  }

  const parsed = fieldsOptions.safeParse(options ?? {});

  return parsed.success
    ? { ok: true, options: parsed.data }
    : { message: "fields is a list of field ids", ok: false };
};

/** For tests of placement only: options pass through unchecked. */
export const keepOptions: OptionsParser = (_id, options) => ({ ok: true, options: options ?? {} });

export const doc = (partial: Partial<LayoutDoc> = {}) => ({
  items: partial.items ?? {},
  order: partial.order ?? {},
});
