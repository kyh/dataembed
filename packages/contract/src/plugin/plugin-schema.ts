import { z } from "zod";

import { pluginActionInfoSchema } from "../action/action-schema";
import { jsonObjectSchema } from "../value/value-schema";
import { iconNameSchema } from "../icon";
import { slotIdSchema } from "./slots";
import { pluginIdSchema, pluginTierSchema, workspacePluginIdSchema } from "./type-id";
import { workspacePluginDetailSchema, workspacePluginInfoSchema } from "./workspace-plugin-schema";

export const pluginRefInput = z.object({
  pluginId: z.union([pluginIdSchema, workspacePluginIdSchema]),
});

export const setPluginEnabledInput = z.object({ enabled: z.boolean(), pluginId: pluginIdSchema });

export const updatePluginSettingsInput = z.object({
  pluginId: pluginIdSchema,
  settings: jsonObjectSchema.describe("Setting key → value; null resets a setting to its default"),
});

export type UpdatePluginSettingsInput = z.infer<typeof updatePluginSettingsInput>;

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
    fieldTypes: z.array(z.string()),
    kind: z.literal("viewTypes"),
    options: jsonObjectSchema,
  }),
  z.object({
    ...contributionInfoBase,
    fieldTypes: z.array(z.string()),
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
