import type {
  BundledPluginInfo,
  PluginContributionInfo,
  PluginInfo,
} from "@repo/contract/plugin/plugin-schema";
import type { SlotId } from "@repo/contract/plugin/slots";
import { pluralize } from "@repo/contract/text";
import { parseObjectSchema } from "@/components/forms/json-schema";

type ContributionKind = PluginContributionInfo["kind"];

/** What each contribution is, as a plugin's page names it ("What it adds"). */
const KIND_LABELS = {
  connectionForms: "Connection form",
  fieldTypes: "Field type",
  samples: "Sample database",
  viewTypes: "View",
} as const satisfies Record<Exclude<ContributionKind, "panels">, string>;

/** A panel is named by where it goes. */
const PANEL_LABELS = {
  "home.main": "Home section",
  "record.aside": "Record section",
  "record.tabs": "Record section",
  "shell.aside": "Side panel",
  "shell.sidebar": "Sidebar section",
} as const satisfies Record<SlotId, string>;

/** What a panel in `slot` is, as a plugin's page names it. */
export const panelLabel = (slot: SlotId): string => PANEL_LABELS[slot];

export const contributionLabel = (contribution: PluginContributionInfo): string =>
  contribution.kind === "panels" ? panelLabel(contribution.slot) : KIND_LABELS[contribution.kind];

/** The noun a contribution counts as on a plugin's card: every section is a "section". */
const nounOf = (contribution: PluginContributionInfo): string => {
  if (contribution.kind === "panels") {
    return contribution.slot === "shell.aside" ? "side panel" : "section";
  }
  return KIND_LABELS[contribution.kind].toLowerCase();
};

/** A noun per thing a plugin adds: a workspace plugin adds only sections. */
const nounsOf = (plugin: PluginInfo): string[] =>
  plugin.origin === "workspace"
    ? plugin.panels.map(() => "section")
    : [...plugin.actions.map(() => "action"), ...plugin.contributions.map(nounOf)];

/** "Adds 1 action, 2 views, 3 sections": what a plugin adds, counted; null when nothing. */
export const addsLine = (plugin: PluginInfo): string | null => {
  const counts = new Map<string, number>();
  for (const noun of nounsOf(plugin)) {
    counts.set(noun, (counts.get(noun) ?? 0) + 1);
  }
  if (counts.size === 0) {
    return null;
  }
  return `Adds ${[...counts].map(([noun, count]) => pluralize(count, noun)).join(", ")}`;
};

/** One without settings has an empty object schema. */
export const hasSettings = (plugin: BundledPluginInfo) => {
  const { fields, unsupported } = parseObjectSchema(plugin.settings.schema);
  return fields.length > 0 || unsupported.length > 0;
};
