import { z } from "zod";

import { attributeRefSchema, objectRefSchema, recordIdSchema } from "../crm/ref-schema";
import type { JsonObject, JsonValue } from "../crm/value-schema";
import { jsonObjectSchema } from "../crm/value-schema";
import { MAX_RECORDS_PER_WRITE } from "../record/record-schema";

/** A plugin id: kebab-case, also the namespace for its field types, actions and storage. */
export const pluginIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/u)
  .max(60);

/** What an action operates on, which decides where the UI offers it. */
const actionTargetKindSchema = z.enum(["workspace", "object", "records", "attribute"]);
export type ActionTargetKind = z.infer<typeof actionTargetKindSchema>;

const actionTargetSchema = z
  .object({
    /** For attribute actions: an attribute of `object` (id, slug or label). */
    attributeId: attributeRefSchema.optional(),
    object: objectRefSchema.optional(),
    recordIds: z.array(recordIdSchema).max(MAX_RECORDS_PER_WRITE).optional(),
  })
  .describe(
    "What the action runs on: an object for object actions, plus record ids for records actions, plus an attribute for attribute actions; nothing for workspace actions",
  );
export type ActionTarget = z.infer<typeof actionTargetSchema>;

export const runActionInput = z.object({
  actionId: z.string().min(1).max(80),
  input: jsonObjectSchema.default({}).describe("The action's input, matching its JSON Schema"),
  pluginId: pluginIdSchema,
  target: actionTargetSchema.default({}),
});
export type RunActionInput = z.infer<typeof runActionInput>;

export const pluginRefInput = z.object({ pluginId: pluginIdSchema });

export const setPluginEnabledInput = z.object({ enabled: z.boolean(), pluginId: pluginIdSchema });

/** Settings, validated against the plugin's manifest; `null` resets one, omitted ones are kept. */
export const updatePluginSettingsInput = z.object({
  pluginId: pluginIdSchema,
  settings: jsonObjectSchema.describe("Setting key → value; null resets a setting to its default"),
});
export type UpdatePluginSettingsInput = z.infer<typeof updatePluginSettingsInput>;

/** Secret values are write-only: a value sets one, `null` or blank clears it, omitted keys are kept. */
export const setPluginSecretsInput = z.object({
  pluginId: pluginIdSchema,
  secrets: z
    .record(z.string(), z.string().max(4000).nullable())
    .meta({ writeOnly: true })
    .describe("Secret key → value (write-only); null clears a stored secret"),
});
export type SetPluginSecretsInput = z.infer<typeof setPluginSecretsInput>;

export const listActionsInput = z.object({
  object: objectRefSchema
    .optional()
    .describe("The actions for this object's records and attributes; omit for workspace actions"),
});

/** Readiness, independent of `enabled`: a disabled plugin can still report what it needs. */
const pluginStatusSchema = z.enum(["ready", "needs_configuration"]);
export type PluginStatus = z.infer<typeof pluginStatusSchema>;

type PluginSettingType = "string" | "text" | "number" | "boolean" | "select";

export interface PluginSettingInfo {
  default: JsonValue;
  description: string | null;
  /** True for `number` settings that take whole numbers only. */
  integer: boolean;
  key: string;
  label: string;
  /** Bounds for `number` settings. */
  max: number | null;
  /** The longest value `string` and `text` settings take. */
  maxLength: number | null;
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

/** Where a plugin is listed. */
export const PLUGIN_CATEGORIES = ["agents", "ai", "data", "integrations", "productivity"] as const;
export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number];

export interface PluginInfo {
  actions: PluginActionInfo[];
  category: PluginCategory;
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

export const RUN_STATUSES = ["queued", "running", "completed", "failed", "cancelled"] as const;
const runStatusSchema = z.enum(RUN_STATUSES);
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

export const RUN_EVENT_LEVELS = ["info", "warn", "error"] as const;

export interface RunEvent {
  createdAt: string;
  id: string;
  level: (typeof RUN_EVENT_LEVELS)[number];
  message: string;
}

export type ActionResult =
  | { data: JsonValue; kind: "result"; message: string | null }
  | { kind: "run"; run: Run };

export const listRunsInput = z.object({
  /** Opaque cursor from a previous page's `nextCursor` (newest first). */
  cursor: z.string().max(500).optional().describe("nextCursor from the previous page"),
  limit: z.number().int().min(1).max(100).default(20),
  object: objectRefSchema.optional().describe("Only runs on this object"),
  status: runStatusSchema.optional(),
});
export type ListRunsInput = z.infer<typeof listRunsInput>;

export const runIdInput = z.object({ runId: z.uuid() });

/** The longest `runs.get` waits for a run to settle. */
export const MAX_RUN_WAIT_SECONDS = 20;

export const getRunInput = runIdInput.extend({
  waitSeconds: z
    .number()
    .int()
    .min(1)
    .max(MAX_RUN_WAIT_SECONDS)
    .optional()
    .describe(
      `Wait up to this many seconds (at most ${MAX_RUN_WAIT_SECONDS}) for the run to finish before answering`,
    ),
});
