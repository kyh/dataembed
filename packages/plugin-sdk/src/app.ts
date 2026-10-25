/**
 * Client-side plugin API. A plugin's `src/app.tsx` default-exports `definePluginApp(manifest,
 * {...})`. Everything here is optional: without a custom cell the grid renders the overlay value
 * generically, without a form an action gets a schema-driven one, without a panel the settings
 * page renders the manifest's descriptors.
 */
import type { ComponentType } from "react";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CellMeta, JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type {
  ActionTarget,
  PluginActionInfo,
  PluginInfo,
} from "@repo/contract/plugin/plugin-schema";

import type { PluginManifest } from "./manifest";

export interface FieldCellProps {
  attribute: Attribute;
  meta: CellMeta | null;
  objectId: string;
  /** Present when the type declares a `cellAction`; queues a run for this one cell. */
  onRun: (() => void) | null;
  recordId: string;
  value: JsonValue;
}

export interface FieldConfigFormProps {
  /** Every attribute on the object, for prompts that reference other fields. */
  attributes: Attribute[];
  object: CrmObject;
  onChange: (next: JsonObject) => void;
  /** The current `config.plugin`. */
  value: JsonObject;
}

export interface FieldTypeAppDefinition {
  Cell?: ComponentType<FieldCellProps>;
  ConfigForm?: ComponentType<FieldConfigFormProps>;
  /** Local id, matching the server registration. */
  type: string;
  /**
   * Checks a draft of the field's plugin config (`config.plugin`) before it is saved: a message
   * for the person ("Write a prompt"), or null when it can be saved. The server validates again.
   */
  validateConfig?: (config: JsonObject) => string | null;
}

export interface ActionFormProps {
  action: PluginActionInfo;
  object: CrmObject | null;
  onCancel: () => void;
  onSubmit: (input: JsonObject) => void;
  submitting: boolean;
  target: ActionTarget;
}

export interface PluginSettingsPanelProps {
  plugin: PluginInfo;
}

export interface PluginAppDefinition {
  /** Custom forms by action id. */
  actionForms?: Record<string, ComponentType<ActionFormProps>>;
  fieldTypes?: FieldTypeAppDefinition[];
  id: string;
  /** Rendered above the default settings form on the plugin's settings page. */
  SettingsPanel?: ComponentType<PluginSettingsPanelProps>;
}

export const definePluginApp = (
  manifest: PluginManifest,
  definition: Omit<PluginAppDefinition, "id">,
): PluginAppDefinition => ({ ...definition, id: manifest.id });
