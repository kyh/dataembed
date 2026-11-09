// Schemas are converted once and cached.
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type {
  BundledPluginInfo,
  PluginActionInfo,
  PluginContributionInfo,
} from "@repo/contract/plugin/plugin-schema";
import { contributionId } from "@repo/contract/plugin/type-id";
import { z } from "zod";

import type { InstallationState } from "./installation-store";
import { followsDefault, isEnabled } from "./installation-store";
import { effectiveSettings, settingsJsonSchema } from "./plugin-settings";
import { unreadyReason } from "./readiness";
import type { LoadedPlugin, PluginRegistry, RegisteredAction } from "./registry";

const schemaCache = new WeakMap<z.ZodType, JsonObject>();

/** Types JSON Schema can't express become `{}` rather than failing the listing. */
const toJsonSchema = (schema: z.ZodType): JsonObject => {
  const cached = schemaCache.get(schema);
  if (cached) {
    return cached;
  }
  const converted = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  const json = jsonObjectSchema.parse(converted);
  schemaCache.set(schema, json);
  return json;
};

export const toActionInfo = (action: RegisteredAction): PluginActionInfo => ({
  attributeTypes: action.attributeTypes,
  description: action.description,
  destructive: action.destructive,
  icon: action.icon,
  id: action.id,
  input: toJsonSchema(action.input),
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
      config: fieldType.pluginConfig ? toJsonSchema(fieldType.pluginConfig) : null,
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

/** A plugin that is off needs nothing yet: its readiness shows once it's turned on. */
const stateOf = ({
  installation,
  plugin,
}: PluginInfoSource): Pick<BundledPluginInfo, "state" | "stateMessage"> => {
  if (!isEnabled(plugin.manifest, installation)) {
    return { state: "disabled", stateMessage: null };
  }
  const unready = unreadyReason(plugin.manifest);
  return unready === null
    ? { state: "enabled", stateMessage: null }
    : { state: "needs_configuration", stateMessage: unready };
};

export const toPluginInfo = (source: PluginInfoSource): BundledPluginInfo => {
  const { installation, plugin, registry } = source;
  const { manifest } = plugin;
  return {
    actions: [...plugin.actions.values()].map(toActionInfo),
    category: manifest.category,
    contributions: contributionsOf(plugin, registry),
    description: manifest.description,
    followsDefault: followsDefault(manifest, installation),
    icon: manifest.icon,
    id: manifest.id,
    name: manifest.name,
    origin: "bundled",
    settings: {
      schema: settingsJsonSchema(manifest.settings),
      values: effectiveSettings(manifest, installation.settings),
    },
    ...stateOf(source),
    tier: manifest.tier,
  };
};
