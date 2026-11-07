/**
 * Plugin → `PluginInfo` DTO: manifest metadata, the workspace's state (on or off, and for one that
 * is on, ready or what it needs), the settings form (its JSON Schema and the current values),
 * secrets as set/unset flags only, its actions, and everything it contributes with the schemas
 * forms, the copilot and MCP render. Schemas are converted once and cached.
 */
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type {
  PluginActionInfo,
  PluginContributionInfo,
  PluginInfo,
} from "@repo/contract/plugin/plugin-schema";
import { contributionId } from "@repo/contract/plugin/type-id";
import { z } from "zod";

import type { InstallationState } from "./installation-store";
import { followsDefault, isEnabled } from "./installation-store";
import { openPluginSecrets, secretInfos } from "./plugin-secrets";
import { effectiveSettings, settingsJsonSchema } from "./plugin-settings";
import type { PluginReadinessState } from "./readiness";
import type { LoadedPlugin, PluginRegistry, RegisteredAction } from "./registry";

const schemaCache = new WeakMap<z.ZodType, JsonObject>();

/**
 * A zod schema as plain JSON Schema (the input side: defaults make fields optional). Types JSON
 * Schema can't express become `{}` rather than failing the listing.
 */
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

/** Everything a plugin adds, in kind order (CONTRIBUTION_KINDS) then declaration order. */
const contributionsOf = (
  plugin: LoadedPlugin,
  registry: PluginRegistry,
): PluginContributionInfo[] => {
  const { manifest } = plugin;
  const own = <T extends { pluginId: string }>(entries: Iterable<T>) =>
    [...entries].filter((entry) => entry.pluginId === manifest.id);
  return [
    ...(manifest.contributes.dataSourceKinds ?? []).map((kind): PluginContributionInfo => ({
      capabilities: kind.capabilities,
      description: kind.description,
      icon: kind.icon,
      id: contributionId(manifest, "dataSourceKinds", kind.id),
      kind: "dataSourceKinds",
      title: kind.title,
    })),
    ...own(registry.fieldTypes.values()).map((fieldType): PluginContributionInfo => ({
      cellAction: fieldType.cellAction,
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
    ...(manifest.contributes.templates ?? []).map((template): PluginContributionInfo => ({
      description: template.description,
      icon: manifest.icon,
      id: contributionId(manifest, "templates", template.id),
      kind: "templates",
      objects: [...template.objects],
      title: template.title,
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

/** What `toPluginInfo` reads: a plugin's installation, and its readiness when it is on. */
export interface PluginInfoSource {
  installation: InstallationState;
  organizationId: string;
  plugin: LoadedPlugin;
  /** Null for a plugin that is off: it gets no readiness check. */
  readiness: PluginReadinessState | null;
  registry: PluginRegistry;
}

const stateOf = ({ installation, plugin, readiness }: PluginInfoSource) => {
  if (!isEnabled(plugin.manifest, installation) || readiness === null) {
    return { state: "disabled", stateMessage: null } as const;
  }
  if (readiness.ready) {
    return { state: "enabled", stateMessage: null } as const;
  }
  return {
    state: readiness.transient ? "unavailable" : "needs_configuration",
    stateMessage: readiness.message,
  } as const;
};

export const toPluginInfo = (source: PluginInfoSource): PluginInfo => {
  const { installation, organizationId, plugin, registry } = source;
  const { manifest } = plugin;
  const secrets = openPluginSecrets(installation.secrets, organizationId, manifest.id);
  return {
    actions: [...plugin.actions.values()].map(toActionInfo),
    category: manifest.category,
    contributions: contributionsOf(plugin, registry),
    description: manifest.description,
    followsDefault: followsDefault(manifest, installation),
    icon: manifest.icon,
    id: manifest.id,
    name: manifest.name,
    secrets: secretInfos(manifest, secrets),
    settings: {
      schema: settingsJsonSchema(manifest.settings),
      values: effectiveSettings(manifest, installation.settings),
    },
    ...stateOf(source),
    tier: manifest.tier,
  };
};
