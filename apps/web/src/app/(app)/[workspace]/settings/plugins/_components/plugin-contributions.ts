import type {
  BundledPluginSummary,
  PluginContributionSummary,
  PluginSummary,
} from "@repo/contract/plugin/plugin-schema";
import type { SlotId } from "@repo/contract/plugin/slots";
import { pluralize } from "@repo/contract/text";

import { parseObjectSchema } from "@/components/forms/json-schema";

type ContributionKind = PluginContributionSummary["kind"];

const KIND_LABELS = {
  dataSourceTypes: "Data source type",
  samples: "Sample database",
  viewTypes: "View",
} as const satisfies Record<Exclude<ContributionKind, "panels">, string>;

const PANEL_LABELS = {
  "home.main": "Home section",
  "record.sidebar": "Record section",
  "record.tabs": "Record section",
  "shell.sidePanel": "Side panel",
  "shell.sidebar": "Sidebar section",
} as const satisfies Record<SlotId, string>;

/** What a panel in `slot` is, as a plugin's page names it. */
export const panelLabel = (slot: SlotId) => PANEL_LABELS[slot];

export const contributionLabel = (contribution: PluginContributionSummary) =>
  contribution.kind === "panels" ? panelLabel(contribution.slot) : KIND_LABELS[contribution.kind];

const nounOf = (contribution: PluginContributionSummary) => {
  if (contribution.kind === "panels") {
    return contribution.slot === "shell.sidePanel" ? "side panel" : "section";
  }

  return KIND_LABELS[contribution.kind].toLowerCase();
};

const nounsOf = (plugin: PluginSummary) =>
  (plugin.origin === "workspace"
    ? plugin.panels.map(() => "section")
    : [
        ...plugin.actions.map(() => "action"),
        ...plugin.contributions.map(nounOf),
      ]) satisfies string[];

/** "Adds 1 action, 2 views, 3 sections": what a plugin adds, counted; null when nothing. */
export const addsLine = (plugin: PluginSummary) => {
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
export const hasSettings = (plugin: BundledPluginSummary) => {
  const { items, unsupported } = parseObjectSchema(plugin.settings.schema);

  return items.length > 0 || unsupported.length > 0;
};
