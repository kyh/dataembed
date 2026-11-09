import { z } from "zod";

import { attributeRefSchema, objectRefSchema, recordIdSchema } from "../crm/ref-schema";
import { jsonObjectSchema, jsonValueSchema } from "../crm/value-schema";
import { iconNameSchema } from "../icon";
import { jobSchema } from "../job/job-schema";
import { MAX_RECORDS_PER_WRITE } from "../record/record-schema";
import { slotIdSchema } from "./slots";
import { pluginIdSchema, pluginTierSchema, workspacePluginIdSchema } from "./type-id";
import { workspacePluginDetailSchema, workspacePluginInfoSchema } from "./workspace-plugin-schema";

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

export const updatePluginSettingsInput = z.object({
  pluginId: pluginIdSchema,
  settings: jsonObjectSchema.describe("Setting key → value; null resets a setting to its default"),
});
export type UpdatePluginSettingsInput = z.infer<typeof updatePluginSettingsInput>;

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
  envFallback: z.boolean(),
  isSet: z.boolean(),
  key: z.string(),
  label: z.string(),
});
export type PluginSecretInfo = z.infer<typeof pluginSecretInfoSchema>;

const objectCapabilitySchema = z.enum(["insert", "update", "delete"]);
export type ObjectCapability = z.infer<typeof objectCapabilitySchema>;

export const pluginActionInfoSchema = z.object({
  /** Empty: any. */
  attributeTypes: z.array(z.string()),
  description: z.string(),
  destructive: z.boolean(),
  icon: z.string(),
  id: z.string(),
  /** JSON Schema. */
  input: jsonObjectSchema,
  pluginId: z.string(),
  /** Hidden on, and refused for, objects without them. */
  requires: z.array(objectCapabilitySchema),
  target: actionTargetKindSchema,
  title: z.string(),
});
export type PluginActionInfo = z.infer<typeof pluginActionInfoSchema>;

const pluginCategorySchema = z.enum(["agents", "ai", "data", "views"]);
export type PluginCategory = z.infer<typeof pluginCategorySchema>;

// `needs_configuration`: on, and a setting would fix it; `unavailable`: on, and no setting fixes
// it (what it runs on can't be reached). Core plugins are never `disabled`.
const pluginStateSchema = z.enum(["enabled", "disabled", "needs_configuration", "unavailable"]);
export type PluginState = z.infer<typeof pluginStateSchema>;

export const isNotReady = (state: PluginState) =>
  state === "needs_configuration" || state === "unavailable";

const contributionInfoBase = {
  description: z.string().nullable(),
  icon: iconNameSchema,
  id: z.string(),
  title: z.string(),
};

const pluginContributionInfoSchema = z.discriminatedUnion("kind", [
  z.object({
    ...contributionInfoBase,
    config: jsonObjectSchema.nullable(),
    kind: z.literal("fieldTypes"),
  }),
  z.object({
    ...contributionInfoBase,
    attributeTypes: z.array(z.string()),
    kind: z.literal("viewTypes"),
    options: jsonObjectSchema,
  }),
  z.object({
    ...contributionInfoBase,
    attributeTypes: z.array(z.string()),
    /** Null: offered in "Add section", not placed. */
    default: z.object({ order: z.number() }).nullable(),
    kind: z.literal("panels"),
    options: jsonObjectSchema.nullable(),
    slot: slotIdSchema,
  }),
  z.object({ ...contributionInfoBase, kind: z.literal("connectionForms") }),
  z.object({ ...contributionInfoBase, kind: z.literal("samples"), tables: z.array(z.string()) }),
]);
export type PluginContributionInfo = z.infer<typeof pluginContributionInfoSchema>;

export const bundledPluginInfoSchema = z.object({
  actions: z.array(pluginActionInfoSchema),
  category: pluginCategorySchema,
  contributions: z.array(pluginContributionInfoSchema),
  description: z.string(),
  /** Nobody turned it on or off here; always for core. */
  followsDefault: z.boolean(),
  icon: iconNameSchema,
  id: z.string(),
  name: z.string(),
  origin: z.literal("bundled"),
  secrets: z.array(pluginSecretInfoSchema),
  settings: z.object({ schema: jsonObjectSchema, values: jsonObjectSchema }),
  state: pluginStateSchema,
  stateMessage: z.string().nullable(),
  tier: pluginTierSchema,
});
export type BundledPluginInfo = z.infer<typeof bundledPluginInfoSchema>;

export const pluginInfoSchema = z.discriminatedUnion("origin", [
  bundledPluginInfoSchema,
  workspacePluginInfoSchema,
]);
export type PluginInfo = z.infer<typeof pluginInfoSchema>;

export const pluginDetailSchema = z.discriminatedUnion("origin", [
  bundledPluginInfoSchema,
  workspacePluginDetailSchema,
]);
export type PluginDetail = z.infer<typeof pluginDetailSchema>;

export const isBundled = (plugin: PluginInfo): plugin is BundledPluginInfo =>
  plugin.origin === "bundled";

export const actionResultSchema = z.discriminatedUnion("kind", [
  z.object({ data: jsonValueSchema, kind: z.literal("result"), message: z.string().nullable() }),
  z.object({ job: jobSchema, kind: z.literal("job"), message: z.string().nullable() }),
]);
export type ActionResult = z.infer<typeof actionResultSchema>;
