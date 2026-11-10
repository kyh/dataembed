import type {
  BundledPluginInfo,
  PluginActionInfo,
  PluginContributionInfo,
} from "@repo/contract/plugin/plugin-schema";
import { contributionId } from "@repo/contract/plugin/type-id";

import { pluginStatusOf } from "./availability";
import type { InstallationState } from "./installation-store";
import { inputJsonSchema } from "./json-schema";
import { effectiveSettings } from "./plugin-settings";
import type { LoadedPlugin, PluginRegistry, RegisteredAction } from "./registry";

export const toActionInfo = (action: RegisteredAction): PluginActionInfo => ({
  attributeTypes: action.attributeTypes,
  description: action.description,
  icon: action.icon,
  id: action.id,
  // A type JSON Schema can't express shows as `{}` rather than failing the listing.
  input: inputJsonSchema(action.input, { unrepresentable: "any" }),
  pluginId: action.pluginId,
  requires: [...action.requires],
  target: action.target,
  title: action.title,
});

const contributionsOf = (
  plugin: LoadedPlugin,
  registry: PluginRegistry,
): PluginContributionInfo[] => {
  const { manifest } = plugin;
  const own = <T extends { pluginId: string }>(entries: Iterable<T>) =>
    [...entries].filter((entry) => entry.pluginId === manifest.id);
  return [
    ...(manifest.contributes.connectionForms ?? []).map((form): PluginContributionInfo => ({
      description: form.description,
      icon: form.icon,
      id: contributionId(manifest, "connectionForms", form.id),
      kind: "connectionForms",
      title: form.title,
    })),
    ...own(registry.fieldTypes.values()).map((fieldType): PluginContributionInfo => ({
      description: fieldType.description,
      icon: fieldType.icon,
      id: fieldType.type,
      kind: "fieldTypes",
      title: fieldType.label,
    })),
    ...own(registry.panels.values()).map(
      ({ declaration, id, optionsSchema }): PluginContributionInfo => ({
        attributeTypes: [...(declaration.when?.attributeTypes ?? [])],
        default: declaration.default ?? null,
        description: declaration.description ?? null,
        icon: declaration.icon,
        id,
        kind: "panels",
        options: optionsSchema,
        slot: declaration.slot,
        title: declaration.title,
      }),
    ),
    ...(manifest.contributes.samples ?? []).map((sample): PluginContributionInfo => ({
      description: sample.description,
      icon: sample.icon,
      id: contributionId(manifest, "samples", sample.id),
      kind: "samples",
      tables: [...sample.tables],
      title: sample.title,
    })),
    ...own(registry.viewTypes.values()).map(
      ({ declaration, id, optionsSchema, when }): PluginContributionInfo => ({
        attributeTypes: [...(when?.attributeTypes ?? [])],
        description: declaration.description,
        icon: declaration.icon,
        id,
        kind: "viewTypes",
        options: optionsSchema,
        title: declaration.title,
      }),
    ),
  ];
};

export interface PluginInfoSource {
  installation: InstallationState;
  plugin: LoadedPlugin;
  registry: PluginRegistry;
}

export const toPluginInfo = ({
  installation,
  plugin,
  registry,
}: PluginInfoSource): BundledPluginInfo => {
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
  };
};
