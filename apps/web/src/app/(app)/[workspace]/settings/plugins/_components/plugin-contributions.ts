import type { PluginContributionInfo, PluginInfo } from "@repo/contract/plugin/plugin-schema";
import type { SlotId } from "@repo/contract/plugin/slots";
import { pluralize } from "@repo/contract/text";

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

export const contributionLabel = (contribution: PluginContributionInfo): string =>
  contribution.kind === "panels" ? PANEL_LABELS[contribution.slot] : KIND_LABELS[contribution.kind];

/** The noun a contribution counts as on a plugin's card: every section is a "section". */
const nounOf = (contribution: PluginContributionInfo): string => {
  if (contribution.kind === "panels") {
    return contribution.slot === "shell.aside" ? "side panel" : "section";
  }
  return KIND_LABELS[contribution.kind].toLowerCase();
};

/** "Adds 1 action, 2 views, 3 sections": what a plugin adds, counted; null when nothing. */
export const addsLine = (plugin: PluginInfo): string | null => {
  const counts = new Map<string, number>();
  if (plugin.actions.length > 0) {
    counts.set("action", plugin.actions.length);
  }
  for (const contribution of plugin.contributions) {
    const noun = nounOf(contribution);
    counts.set(noun, (counts.get(noun) ?? 0) + 1);
  }
  if (counts.size === 0) {
    return null;
  }
  return `Adds ${[...counts].map(([noun, count]) => pluralize(count, noun)).join(", ")}`;
};
