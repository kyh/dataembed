import type { PlaceId } from "@repo/contract/plugin/places";
import type {
  BundledPluginSummary,
  PluginContributionSummary,
  PluginSummary,
} from "@repo/contract/plugin/plugin-schema";
import { pluralize } from "@repo/contract/text";

import { parseObjectSchema } from "#/components/forms/json-schema.ts";

type ContributionKind = PluginContributionSummary["kind"];

const KIND_LABELS = {
  dataSourceTypes: "Data source type",
  samples: "Sample database",
  viewTypes: "View",
} as const satisfies Record<Exclude<ContributionKind, "panels">, string>;

const PANEL_LABELS = {
  home: "Home section",
  "record.side": "Record section",
  "record.tabs": "Record section",
  beside: "Beside",
  rail: "Rail button",
  sidebar: "Sidebar",
} as const satisfies Record<PlaceId, string>;

/** What a panel in `place` is, as a plugin's page names it. */
export const panelLabel = (place: PlaceId) => PANEL_LABELS[place];

export const contributionLabel = (contribution: PluginContributionSummary) =>
  contribution.kind === "panels" ? panelLabel(contribution.place) : KIND_LABELS[contribution.kind];

const nounOf = (contribution: PluginContributionSummary) => {
  if (contribution.kind === "panels") {
    return contribution.place === "beside" ? "panel beside the page" : "section";
  }

  return KIND_LABELS[contribution.kind].toLowerCase();
};

const nounsOf = (plugin: PluginSummary) =>
  (plugin.origin === "workspace"
    ? [
        ...plugin.pages.map(() => "page"),
        ...plugin.panels.map(() => "section"),
        ...plugin.actions.map(() => "action"),
        ...plugin.skills.map(() => "skill"),
        ...plugin.profiles.map(() => "agent profile"),
        ...plugin.templates.map(() => "template"),
        ...plugin.themes.map(() => "theme"),
      ]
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

  const parts = [
    ...[...counts].map(([noun, count]) => pluralize(count, noun)),
    ...(plugin.origin === "workspace" && plugin.instructions !== null
      ? ["instructions for agents"]
      : []),
  ];

  return parts.length === 0 ? null : `Adds ${parts.join(", ")}`;
};

/** One without settings has an empty object schema. */
export const hasSettings = (plugin: BundledPluginSummary) => {
  const { items, unsupported } = parseObjectSchema(plugin.settings.schema);

  return items.length > 0 || unsupported.length > 0;
};
