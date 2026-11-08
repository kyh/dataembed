import { z } from "zod";

import { attributeRefSchema, objectRefSchema, recordIdSchema } from "../crm/ref-schema";
import { jsonObjectSchema, jsonValueSchema } from "../crm/value-schema";
import { iconNameSchema } from "../icon";
import { jobSchema } from "../job/job-schema";
import { MAX_RECORDS_PER_WRITE } from "../record/record-schema";
import { slotIdSchema } from "./slots";
import { pluginIdSchema, pluginTierSchema, workspacePluginIdSchema } from "./type-id";
import { workspacePluginDetailSchema, workspacePluginInfoSchema } from "./workspace-plugin-schema";

/** What an action operates on, which decides where the UI offers it. */
export const actionTargetKindSchema = z.enum(["workspace", "object", "records", "attribute"]);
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

export const pluginRefInput = z.object({
  pluginId: z.union([pluginIdSchema, workspacePluginIdSchema]),
});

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

const pluginSecretInfoSchema = z.object({
  description: z.string().nullable(),
  /** True when the deployment provides the value through an environment variable. */
  envFallback: z.boolean(),
  /** True when the workspace stored its own value. */
  isSet: z.boolean(),
  key: z.string(),
  label: z.string(),
});
export type PluginSecretInfo = z.infer<typeof pluginSecretInfoSchema>;

/** What an object lets records do: be created, edited, deleted (`canInsert`/`canUpdate`/`canDelete`). */
const objectCapabilitySchema = z.enum(["insert", "update", "delete"]);
export type ObjectCapability = z.infer<typeof objectCapabilitySchema>;

export const pluginActionInfoSchema = z.object({
  /** For `attribute` actions: the attribute types it applies to (empty = any). */
  attributeTypes: z.array(z.string()),
  description: z.string(),
  destructive: z.boolean(),
  icon: z.string(),
  id: z.string(),
  /** JSON Schema of the action's input. */
  input: jsonObjectSchema,
  pluginId: z.string(),
  /**
   * Capabilities the target object must have (empty when it needs none): the action is hidden
   * on, and refused for, objects without them.
   */
  requires: z.array(objectCapabilitySchema),
  target: actionTargetKindSchema,
  title: z.string(),
});
export type PluginActionInfo = z.infer<typeof pluginActionInfoSchema>;

/** Where a plugin is listed. */
const pluginCategorySchema = z.enum(["agents", "ai", "data", "views"]);
export type PluginCategory = z.infer<typeof pluginCategorySchema>;

/**
 * Whether a plugin works in this workspace now: `disabled` is off (never for core);
 * `needs_configuration` is on but lacks something to set up; `unavailable` is on and lacks
 * nothing, but what it runs on can't be reached or its readiness check failed, which no setting
 * fixes (`stateMessage` says why, for both). On = not `disabled`.
 */
const pluginStateSchema = z.enum(["enabled", "disabled", "needs_configuration", "unavailable"]);
export type PluginState = z.infer<typeof pluginStateSchema>;

/** Whether a plugin that is on can't work now, for either reason. */
export const isNotReady = (state: PluginState) =>
  state === "needs_configuration" || state === "unavailable";

const contributionInfoBase = {
  description: z.string().nullable(),
  icon: iconNameSchema,
  /** Full id (`text`, `table`, `kanban/board`, `core-record/fields`). */
  id: z.string(),
  title: z.string(),
};

const pluginContributionInfoSchema = z.discriminatedUnion("kind", [
  z.object({
    ...contributionInfoBase,
    /** JSON Schema of the type's `config.plugin`; null when it takes none (every core type). */
    config: jsonObjectSchema.nullable(),
    kind: z.literal("fieldTypes"),
  }),
  z.object({
    ...contributionInfoBase,
    attributeTypes: z.array(z.string()),
    kind: z.literal("viewTypes"),
    /** JSON Schema (input side) of the options a view of this type takes. */
    options: jsonObjectSchema,
  }),
  z.object({
    ...contributionInfoBase,
    attributeTypes: z.array(z.string()),
    /** Placed by default at this order; null: offered in "Add section", not placed. */
    default: z.object({ order: z.number() }).nullable(),
    kind: z.literal("panels"),
    /** JSON Schema (input side) of its options; null when it takes none. */
    options: jsonObjectSchema.nullable(),
    slot: slotIdSchema,
  }),
  z.object({ ...contributionInfoBase, kind: z.literal("connectionForms") }),
  z.object({ ...contributionInfoBase, kind: z.literal("samples"), tables: z.array(z.string()) }),
]);
export type PluginContributionInfo = z.infer<typeof pluginContributionInfoSchema>;

/** A plugin the app ships: on or off per workspace, with settings, secrets and actions. */
export const bundledPluginInfoSchema = z.object({
  actions: z.array(pluginActionInfoSchema),
  category: pluginCategorySchema,
  /** Everything it adds, field types included, in kind order then declaration order. */
  contributions: z.array(pluginContributionInfoSchema),
  description: z.string(),
  /** True while its on/off is the tier's default (nobody turned it on or off here); always for core. */
  followsDefault: z.boolean(),
  icon: iconNameSchema,
  id: z.string(),
  name: z.string(),
  origin: z.literal("bundled"),
  secrets: z.array(pluginSecretInfoSchema),
  /** The settings form: its JSON Schema (input side, defaults) and the current values. */
  settings: z.object({ schema: jsonObjectSchema, values: jsonObjectSchema }),
  /** The one source of truth for on/off: on is `state !== "disabled"`. */
  state: pluginStateSchema,
  /** Why a plugin that is on isn't ready (`isNotReady`), as a sentence to show; null otherwise. */
  stateMessage: z.string().nullable(),
  tier: pluginTierSchema,
});
export type BundledPluginInfo = z.infer<typeof bundledPluginInfoSchema>;

/** A plugin as listed: one the app ships, or one the workspace made (`./workspace-plugin-schema`). */
export const pluginInfoSchema = z.discriminatedUnion("origin", [
  bundledPluginInfoSchema,
  workspacePluginInfoSchema,
]);
export type PluginInfo = z.infer<typeof pluginInfoSchema>;

/** One plugin read in full: a workspace plugin's panels come with their bodies. */
export const pluginDetailSchema = z.discriminatedUnion("origin", [
  bundledPluginInfoSchema,
  workspacePluginDetailSchema,
]);
export type PluginDetail = z.infer<typeof pluginDetailSchema>;

export const isBundled = (plugin: PluginInfo): plugin is BundledPluginInfo =>
  plugin.origin === "bundled";

/** What running an action answers: its result, or the job it started to do the work. */
export const actionResultSchema = z.discriminatedUnion("kind", [
  z.object({ data: jsonValueSchema, kind: z.literal("result"), message: z.string().nullable() }),
  z.object({ job: jobSchema, kind: z.literal("job"), message: z.string().nullable() }),
]);
export type ActionResult = z.infer<typeof actionResultSchema>;
