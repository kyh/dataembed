import { z } from "zod";

import { attributeRefSchema, objectRefSchema, recordIdSchema } from "../crm/ref-schema";
import { jsonObjectSchema, jsonValueSchema } from "../crm/value-schema";
import { iconNameSchema } from "../icon";
import { jobSchema } from "../job/job-schema";
import { objectCapabilitySchema } from "../object/object-schema";
import { MAX_RECORDS_PER_WRITE } from "../record/record-schema";
import { slotIdSchema } from "./slots";
import { pluginIdSchema, pluginTierSchema, workspacePluginIdSchema } from "./type-id";
import { workspacePluginDetailSchema, workspacePluginInfoSchema } from "./workspace-plugin-schema";

export const actionTargetKindSchema = z.enum(["workspace", "object", "records", "attribute"]);

export type ActionTargetKind = z.infer<typeof actionTargetKindSchema>;

const actionTargetSchema = z
  .object({
    attributeId: attributeRefSchema.optional(),
    object: objectRefSchema.optional(),
    recordIds: z
      .array(recordIdSchema)
      .max(MAX_RECORDS_PER_WRITE)
      .optional()
      .describe("A records action's records, in target.object"),
  })
  .describe("Fields by the action's target kind; leave out those it doesn't take");

export type ActionTarget = z.infer<typeof actionTargetSchema>;

const bundledPluginId = pluginIdSchema.describe(
  "A bundled plugin's id, as plugins_list gives it, e.g. ai-enrich",
);

export const runActionInput = z.object({
  actionId: z.string().min(1).max(80).describe("The action's id, as plugins_list_actions gives it"),
  input: jsonObjectSchema.default({}).describe("The action's input, matching its JSON Schema"),
  pluginId: pluginIdSchema.describe(
    "The id of the plugin offering the action, as plugins_list_actions gives it",
  ),
  target: actionTargetSchema.default({}),
});

export type RunActionInput = z.infer<typeof runActionInput>;

export const pluginRefInput = z.object({
  pluginId: z
    .union([pluginIdSchema, workspacePluginIdSchema])
    .describe(
      "A plugin's id, as plugins_list gives it: a bundled one's, or a workspace one's (ws-…)",
    ),
});

export const setPluginEnabledInput = z.object({
  enabled: z.boolean().describe("true turns the plugin on for the workspace, false off"),
  pluginId: bundledPluginId,
});

export const updatePluginSettingsInput = z.object({
  pluginId: bundledPluginId,
  settings: jsonObjectSchema.describe("Setting key → value; null resets a setting to its default"),
});

export type UpdatePluginSettingsInput = z.infer<typeof updatePluginSettingsInput>;

export const listActionsInput = z.object({
  object: objectRefSchema
    .optional()
    .describe("The actions for this object's records and fields; omit for workspace actions"),
});

export const pluginActionInfoSchema = z.object({
  description: z.string(),
  icon: iconNameSchema,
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

export const pluginStatusSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("disabled") }),
  z.object({ byDefault: z.boolean(), state: z.literal("enabled") }),
  z.object({
    byDefault: z.boolean(),
    reason: z.string(),
    state: z.literal("needs_configuration"),
  }),
]);

export type PluginStatus = z.infer<typeof pluginStatusSchema>;

const contributionInfoBase = {
  description: z.string().nullable(),
  icon: iconNameSchema,
  id: z.string(),
  title: z.string(),
};

const pluginContributionInfoSchema = z.discriminatedUnion("kind", [
  z.object({
    ...contributionInfoBase,
    attributeTypes: z.array(z.string()),
    kind: z.literal("viewTypes"),
    options: jsonObjectSchema,
  }),
  z.object({
    ...contributionInfoBase,
    attributeTypes: z.array(z.string()),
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
  icon: iconNameSchema,
  id: z.string(),
  name: z.string(),
  origin: z.literal("bundled"),
  settings: z.object({ schema: jsonObjectSchema, values: jsonObjectSchema }),
  status: pluginStatusSchema,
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
