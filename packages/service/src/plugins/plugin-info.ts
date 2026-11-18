import type {
  BundledPluginInfo,
  PluginContributionInfo,
} from "@repo/contract/plugin/plugin-schema";
import { contributionId } from "@repo/contract/plugin/type-id";

import { pluginStatusOf } from "./availability";
import type { InstallationState } from "./installation-store";
import { inputJsonSchema } from "./json-schema";
import { effectiveSettings } from "./plugin-settings";
import type { LoadedPlugin, PluginRegistry, RegisteredAction } from "./registry";

export const toActionInfo = (action: RegisteredAction) => ({
  description: action.description,
  icon: action.icon,
  id: action.id,
  input: inputJsonSchema(action.input, { unrepresentable: "any" }),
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
    ...(manifest.contributes.connectionForms ?? []).map(
      (form) =>
        ({
          description: form.description,
          icon: form.icon,
          id: contributionId(manifest, "connectionForms", form.id),
          kind: "connectionForms",
          title: form.title,
        }) satisfies PluginContributionInfo,
    ),
    ...own(registry.panels.values()).map(
      ({ declaration, id, optionsSchema }) =>
        ({
          attributeTypes: [...(declaration.when?.attributeTypes ?? [])],
          default: declaration.default ?? null,
          description: declaration.description ?? null,
          icon: declaration.icon,
          id,
          kind: "panels",
          options: optionsSchema,
          slot: declaration.slot,
          title: declaration.title,
        }) satisfies PluginContributionInfo,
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
        }) satisfies PluginContributionInfo,
    ),
    ...own(registry.viewTypes.values()).map(
      ({ declaration, id, optionsSchema }) =>
        ({
          attributeTypes: [...(declaration.when?.attributeTypes ?? [])],
          description: declaration.description,
          icon: declaration.icon,
          id,
          kind: "viewTypes",
          options: optionsSchema,
          title: declaration.title,
        }) satisfies PluginContributionInfo,
    ),
  ];
};

export interface PluginInfoSource {
  installation: InstallationState;
  plugin: LoadedPlugin;
  registry: PluginRegistry;
}

export const toPluginInfo = ({ installation, plugin, registry }: PluginInfoSource) => {
  const { manifest } = plugin;

  return {
    actions: [...plugin.actions.values()].map(toActionInfo),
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
  } satisfies BundledPluginInfo;
};
