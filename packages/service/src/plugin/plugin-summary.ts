import type {
  BundledPluginSummary,
  PluginContributionSummary,
} from "@repo/contract/plugin/plugin-schema";
import { contributionId } from "@repo/contract/plugin/type-id";

import { pluginStatusOf } from "./availability";
import type { InstallationState } from "./installation-store";
import { inputJsonSchema } from "./json-schema";
import { effectiveSettings } from "./plugin-settings";
import type { LoadedPlugin, PluginRegistry, RegisteredAction } from "./registry";

export const toActionSummary = (action: RegisteredAction) => ({
  description: action.description,
  icon: action.icon,
  id: action.id,
  input: inputJsonSchema(action.input),
  pluginId: action.pluginId,
  requires: [...action.requires],
  target: action.target,
  title: action.title,
});

const contributionsOf = (plugin: LoadedPlugin, registry: PluginRegistry) => {
  const { manifest } = plugin;

  const own = <T extends { pluginId: string }>(entries: Iterable<T>) =>
    [...entries].filter((entry) => entry.pluginId === manifest.id);

  return [
    ...(manifest.contributes.dataSourceTypes ?? []).map(
      (form) =>
        ({
          description: form.description,
          icon: form.icon,
          id: contributionId(manifest, "dataSourceTypes", form.id),
          kind: "dataSourceTypes",
          title: form.title,
        }) satisfies PluginContributionSummary,
    ),
    ...own(registry.panels.values()).map(
      ({ declaration, id, optionsSchema }) =>
        ({
          fieldTypes: [...(declaration.when?.fieldTypes ?? [])],
          default: declaration.default ?? null,
          description: declaration.description ?? null,
          icon: declaration.icon,
          id,
          kind: "panels",
          options: optionsSchema,
          place: declaration.place,
          title: declaration.title,
        }) satisfies PluginContributionSummary,
    ),
    ...(manifest.contributes.samples ?? []).map(
      (sample) =>
        ({
          description: sample.description,
          icon: sample.icon,
          id: contributionId(manifest, "samples", sample.id),
          kind: "samples",
          tables: [...sample.tables],
          title: sample.title,
        }) satisfies PluginContributionSummary,
    ),
    ...(manifest.contributes.themes ?? []).map(
      (theme) =>
        ({
          description: theme.description ?? null,
          icon: "palette",
          id: contributionId(manifest, "themes", theme.id),
          kind: "themes",
          title: theme.title,
        }) satisfies PluginContributionSummary,
    ),
    ...own(registry.viewTypes.values()).map(
      ({ declaration, id, optionsSchema }) =>
        ({
          fieldTypes: [...(declaration.when?.fieldTypes ?? [])],
          description: declaration.description,
          icon: declaration.icon,
          id,
          kind: "viewTypes",
          options: optionsSchema,
          title: declaration.title,
        }) satisfies PluginContributionSummary,
    ),
  ];
};

export interface PluginSummarySource {
  installation: InstallationState;
  plugin: LoadedPlugin;
  registry: PluginRegistry;
}

export const toPluginSummary = ({ installation, plugin, registry }: PluginSummarySource) => {
  const { manifest } = plugin;

  return {
    actions: [...plugin.actions.values()].map(toActionSummary),
    category: manifest.category,
    contributions: contributionsOf(plugin, registry),
    description: manifest.description,
    icon: manifest.icon,
    id: manifest.id,
    name: manifest.name,
    origin: "bundled",
    settings: {
      schema: inputJsonSchema(manifest.settings),
      values: effectiveSettings(manifest, installation.settings),
    },
    status: pluginStatusOf(manifest, installation.enabled),
    tier: manifest.tier,
  } satisfies BundledPluginSummary;
};
