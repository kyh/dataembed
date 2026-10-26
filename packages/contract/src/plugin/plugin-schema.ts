import { z } from "zod";

import type { JsonObject, JsonValue } from "../crm/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "../crm/value-schema";

/** A plugin id: kebab-case, also the namespace for its field types, actions and storage. */
export const pluginIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/u)
  .max(60);

/** What an action operates on, which decides where the UI offers it. */
export const actionTargetKindSchema = z.enum(["workspace", "object", "records", "attribute"]);
export type ActionTargetKind = z.infer<typeof actionTargetKindSchema>;

export const actionTargetSchema = z.object({
  attributeId: z.uuid().optional(),
  /** Object id or slug. */
  object: z.string().min(1).max(100).optional(),
  recordIds: z.array(z.string().min(1).max(1000)).max(500).optional(),
});
export type ActionTarget = z.infer<typeof actionTargetSchema>;

export const runActionInput = z.object({
  actionId: z.string().min(1).max(80),
  input: jsonObjectSchema.default({}),
  pluginId: pluginIdSchema,
  target: actionTargetSchema.default({}),
});
export type RunActionInput = z.infer<typeof runActionInput>;

export const pluginRefInput = z.object({ pluginId: pluginIdSchema });

export const setPluginEnabledInput = z.object({ enabled: z.boolean(), pluginId: pluginIdSchema });

export const updatePluginSettingsInput = z.object({
  pluginId: pluginIdSchema,
  /** Secret values are write-only. `null` clears a stored secret; omitted keys are kept. */
  secrets: z.record(z.string(), z.string().max(4000).nullable()).optional(),
  /** Non-secret settings, validated against the plugin's manifest. */
  settings: jsonObjectSchema.optional(),
});
export type UpdatePluginSettingsInput = z.infer<typeof updatePluginSettingsInput>;

export const listActionsInput = z.object({
  /** Object id or slug; omit for workspace actions only. */
  object: z.string().min(1).max(100).optional(),
});

export const callPluginInput = z.object({
  input: jsonValueSchema.default(null),
  method: z.string().min(1).max(80),
  pluginId: pluginIdSchema,
});
export type CallPluginInput = z.infer<typeof callPluginInput>;

/** Readiness, independent of `enabled`: a disabled plugin can still report what it needs. */
export const pluginStatusSchema = z.enum(["ready", "needs_configuration"]);
export type PluginStatus = z.infer<typeof pluginStatusSchema>;

export type PluginSettingType = "string" | "text" | "number" | "boolean" | "select";

export interface PluginSettingInfo {
  default: JsonValue;
  description: string | null;
  /** True for `number` settings that take whole numbers only. */
  integer: boolean;
  key: string;
  label: string;
  /** Bounds for `number` settings. */
  max: number | null;
  min: number | null;
  options: { label: string; value: string }[] | null;
  /** Hint for `string` / `text` settings. */
  placeholder: string | null;
  type: PluginSettingType;
  value: JsonValue;
}

export interface PluginSecretInfo {
  description: string | null;
  /** True when the deployment provides the value through an environment variable. */
  envFallback: boolean;
  /** True when the workspace stored its own value. */
  isSet: boolean;
  key: string;
  label: string;
}

/** What an object lets records do: be created, edited, deleted (`canInsert`/`canUpdate`/`canDelete`). */
export type ObjectCapability = "insert" | "update" | "delete";

export interface PluginActionInfo {
  /** For `attribute` actions: the attribute types it applies to (empty = any). */
  attributeTypes: string[];
  description: string;
  destructive: boolean;
  icon: string;
  id: string;
  /** JSON Schema of the action's input. */
  input: JsonObject;
  pluginId: string;
  /** Changes nothing (e.g. a web search): agents may call it without asking. */
  readOnly: boolean;
  /**
   * Capabilities the target object must have (empty when it needs none): the action is hidden
   * on, and refused for, objects without them.
   */
  requires: ObjectCapability[];
  target: ActionTargetKind;
  title: string;
}

export interface PluginFieldTypeInfo {
  /** Action id that computes a single cell, when the type supports running cells. */
  cellAction: string | null;
  /** JSON Schema of the type's `config.plugin`. */
  config: JsonObject;
  description: string;
  icon: string;
  label: string;
  pluginId: string;
  /** Full type id, `<pluginId>/<type>`. */
  type: string;
}

export interface PluginInfo {
  actions: PluginActionInfo[];
  category: string;
  description: string;
  enabled: boolean;
  fieldTypes: PluginFieldTypeInfo[];
  icon: string;
  id: string;
  name: string;
  secrets: PluginSecretInfo[];
  settings: PluginSettingInfo[];
  status: PluginStatus;
  statusMessage: string | null;
}

export const runStatusSchema = z.enum(["queued", "running", "completed", "failed", "cancelled"]);
export type RunStatus = z.infer<typeof runStatusSchema>;

export interface RunProgress {
  done: number;
  label: string | null;
  total: number | null;
}

export interface Run {
  actionId: string;
  createdAt: string;
  error: string | null;
  finishedAt: string | null;
  id: string;
  objectId: string | null;
  pluginId: string;
  progress: RunProgress;
  result: JsonValue;
  startedAt: string | null;
  status: RunStatus;
  title: string;
}

export interface RunEvent {
  createdAt: string;
  id: string;
  level: "info" | "warn" | "error";
  message: string;
}

export type ActionResult =
  | { data: JsonValue; kind: "result"; message: string | null }
  | { kind: "run"; run: Run };

export const listRunsInput = z.object({
  /** Opaque cursor from a previous page's `nextCursor` (newest first). */
  cursor: z.string().max(500).optional(),
  limit: z.number().int().min(1).max(100).default(20),
  object: z.string().min(1).max(100).optional(),
  status: runStatusSchema.optional(),
});

export const runIdInput = z.object({ id: z.uuid() });
