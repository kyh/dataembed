/**
 * Plugin → `PluginInfo` DTO: manifest metadata, the workspace's state (enabled, readiness,
 * settings with values, secrets as set/unset flags only), and the plugin's actions and field
 * types with their input/config schemas as JSON Schema — the shape forms, the copilot and MCP
 * render. Schemas are converted once per action/type and cached.
 */
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type {
  PluginActionInfo,
  PluginFieldTypeInfo,
  PluginInfo,
} from "@repo/contract/plugin/plugin-schema";
import { z } from "zod";

import { resolveFieldType } from "./registry";
import type { LoadedPlugin, RegisteredAction } from "./registry";
import type { InstallationState } from "./installation-store";
import { openPluginSecrets, secretInfos } from "./plugin-secrets";
import { settingInfos } from "./plugin-settings";
import type { PluginReadinessState } from "./readiness";

const schemaCache = new WeakMap<z.ZodType, JsonObject>();

/**
 * A zod schema as plain JSON Schema (the input side: defaults make fields optional). Types JSON
 * Schema can't express become `{}` rather than failing the listing.
 */
export const toJsonSchema = (schema: z.ZodType): JsonObject => {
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
  readOnly: action.readOnly,
  requires: [...action.requires],
  target: action.target,
  title: action.title,
});

const fieldTypeInfos = (plugin: LoadedPlugin): PluginFieldTypeInfo[] =>
  plugin.fieldTypes.flatMap((type) => {
    const definition = resolveFieldType(type);
    if (!definition) {
      return [];
    }
    return [
      {
        cellAction: definition.cellAction,
        config: definition.pluginConfig ? toJsonSchema(definition.pluginConfig) : {},
        description: definition.description,
        icon: definition.icon,
        label: definition.label,
        pluginId: plugin.manifest.id,
        type,
      },
    ];
  });

export const toPluginInfo = (
  plugin: LoadedPlugin,
  organizationId: string,
  installation: InstallationState,
  readiness: PluginReadinessState,
): PluginInfo => {
  const { manifest } = plugin;
  const secrets = openPluginSecrets(installation.secrets, organizationId, manifest.id);
  return {
    actions: [...plugin.actions.values()].map(toActionInfo),
    category: manifest.category,
    description: manifest.description,
    enabled: installation.enabled,
    fieldTypes: fieldTypeInfos(plugin),
    icon: manifest.icon,
    id: manifest.id,
    name: manifest.name,
    secrets: secretInfos(manifest, secrets),
    settings: settingInfos(manifest, installation.settings),
    status: readiness.status,
    statusMessage: readiness.statusMessage,
  };
};
