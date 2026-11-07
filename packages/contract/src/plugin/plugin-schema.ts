import { z } from "zod";

import { attributeRefSchema, objectRefSchema, recordIdSchema } from "../crm/ref-schema";
import type { JsonObject, JsonValue } from "../crm/value-schema";
import { jsonObjectSchema } from "../crm/value-schema";
import type { DataSourceCapabilities } from "../data-source/kind";
import type { IconName } from "../icon";
import { MAX_RECORDS_PER_WRITE } from "../record/record-schema";
import type { SlotId } from "./slots";
import type { PluginTier } from "./type-id";
import { pluginIdSchema } from "./type-id";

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

/** Where a plugin is listed. */
const PLUGIN_CATEGORIES = ["agents", "ai", "data", "views"] as const;
export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number];

/**
 * Whether a plugin works in this workspace now: `disabled` is off (never for core);
 * `needs_configuration` is on but lacks something to set up; `unavailable` is on and lacks
 * nothing, but what it runs on can't be reached or its readiness check failed, which no setting
 * fixes (`stateMessage` says why, for both). On = not `disabled`.
 */
export type PluginState = "enabled" | "disabled" | "needs_configuration" | "unavailable";

/** Whether a plugin that is on can't work now, for either reason. */
export const isNotReady = (state: PluginState) =>
  state === "needs_configuration" || state === "unavailable";

interface ContributionInfoBase {
  description: string | null;
  icon: IconName;
  /** Full id (`text`, `table`, `kanban/board`, `core-record/fields`). */
  id: string;
  title: string;
}

export type PluginContributionInfo =
  | (ContributionInfoBase & {
      cellAction: string | null;
      /** JSON Schema of the type's `config.plugin`; null when it takes none (every core type). */
      config: JsonObject | null;
      kind: "fieldTypes";
    })
  | (ContributionInfoBase & {
      attributeTypes: string[];
      kind: "viewTypes";
      /** JSON Schema (input side) of the options a view of this type takes. */
      options: JsonObject;
    })
  | (ContributionInfoBase & {
      attributeTypes: string[];
      /** Placed by default at this order; null: offered in "Add section", not placed. */
      default: { order: number } | null;
      kind: "panels";
      /** JSON Schema (input side) of its options; null when it takes none. */
      options: JsonObject | null;
      slot: SlotId;
    })
  | (ContributionInfoBase & { capabilities: DataSourceCapabilities; kind: "dataSourceKinds" })
  | (ContributionInfoBase & { kind: "templates"; objects: string[] });

export interface PluginInfo {
  actions: PluginActionInfo[];
  category: PluginCategory;
  /** Everything it adds, field types included, in kind order then declaration order. */
  contributions: PluginContributionInfo[];
  description: string;
  /** True while its on/off is the tier's default (nobody turned it on or off here); always for core. */
  followsDefault: boolean;
  icon: IconName;
  id: string;
  name: string;
  secrets: PluginSecretInfo[];
  /** The settings form: its JSON Schema (input side, defaults) and the current values. */
  settings: { schema: JsonObject; values: JsonObject };
  /** The one source of truth for on/off: on is `state !== "disabled"`. */
  state: PluginState;
  /** Why a plugin that is on isn't ready (`isNotReady`), as a sentence to show; null otherwise. */
  stateMessage: string | null;
  tier: PluginTier;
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
