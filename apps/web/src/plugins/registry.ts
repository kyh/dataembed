/**
 * App-side plugin registry: the client entries of every first-party plugin, imported statically
 * (the server registry in `@repo/service/plugins/registry` mirrors this list). Whether a plugin is
 * enabled for the workspace is server state (`plugins.list`); this only says what UI a plugin
 * ships for its field types, actions and settings.
 */
import type { ComponentType } from "react";

import aiEnrich from "@repo/plugin-ai-enrich/app";
import copilotInstructions from "@repo/plugin-copilot-instructions/app";
import type {
  ActionFormProps,
  FieldTypeAppDefinition,
  PluginAppDefinition,
} from "@repo/plugin-sdk/app";
import webSearch from "@repo/plugin-web-search/app";

export const PLUGIN_APPS: readonly PluginAppDefinition[] = [
  aiEnrich,
  copilotInstructions,
  webSearch,
];

const appsById = new Map(PLUGIN_APPS.map((app) => [app.id, app]));

export const getPluginApp = (pluginId: string): PluginAppDefinition | null =>
  appsById.get(pluginId) ?? null;

export interface PluginFieldTypeRef {
  /** The type's id inside its plugin, e.g. `ai`. */
  localType: string;
  pluginId: string;
}

/** Splits a plugin attribute type (`ai-enrich/ai`); null for core types, which have no slash. */
export const parsePluginFieldType = (type: string): PluginFieldTypeRef | null => {
  const slash = type.indexOf("/");
  if (slash <= 0 || slash === type.length - 1) {
    return null;
  }
  return { localType: type.slice(slash + 1), pluginId: type.slice(0, slash) };
};

/** The UI a plugin ships for one of its field types (custom cell, config form), if any. */
export const getFieldTypeApp = (
  type: string,
): (FieldTypeAppDefinition & { pluginId: string }) | null => {
  const ref = parsePluginFieldType(type);
  if (!ref) {
    return null;
  }
  const definition = getPluginApp(ref.pluginId)?.fieldTypes?.find(
    (fieldType) => fieldType.type === ref.localType,
  );
  return definition ? { ...definition, pluginId: ref.pluginId } : null;
};

/** A plugin's custom form for an action; null means "render the schema-driven form". */
export const getActionForm = (
  pluginId: string,
  actionId: string,
): ComponentType<ActionFormProps> | null => getPluginApp(pluginId)?.actionForms?.[actionId] ?? null;
