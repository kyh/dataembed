import { z } from "zod";

import { pluginActionSummarySchema } from "../action/action-schema.ts";
import { iconNameSchema } from "../icon.ts";
import { jsonObjectSchema } from "../value/value-schema.ts";
import { placeIdSchema } from "./places.ts";
import { pluginIdSchema, pluginTierSchema, workspacePluginIdSchema } from "./type-id.ts";
import {
  workspacePluginDetailSchema,
  workspacePluginSummarySchema,
} from "./workspace-plugin-schema.ts";

const bundledPluginId = pluginIdSchema.describe(
  "A bundled plugin's id, as plugins_list gives it, e.g. ai-enrich",
);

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

const pluginCategorySchema = z.enum(["agents", "ai", "data", "views"]);

export type PluginCategory = z.infer<typeof pluginCategorySchema>;

const pluginStatusSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("disabled") }),
  z.object({ byDefault: z.boolean(), state: z.literal("enabled") }),
  z.object({
    byDefault: z.boolean(),
    reason: z.string(),
    state: z.literal("needs_configuration"),
  }),
]);

export type PluginStatus = z.infer<typeof pluginStatusSchema>;

const contributionSummaryBase = {
  description: z.string().nullable(),
  icon: iconNameSchema,
  id: z.string(),
  title: z.string(),
};

const pluginContributionSummarySchema = z.discriminatedUnion("kind", [
  z.object({
    ...contributionSummaryBase,
    fieldTypes: z.array(z.string()),
    kind: z.literal("viewTypes"),
    options: jsonObjectSchema,
  }),
  z.object({
    ...contributionSummaryBase,
    fieldTypes: z.array(z.string()),
    default: z.object({ order: z.number() }).nullable(),
    kind: z.literal("panels"),
    options: jsonObjectSchema.nullable(),
    place: placeIdSchema,
  }),
  z.object({ ...contributionSummaryBase, kind: z.literal("dataSourceTypes") }),
  z.object({ ...contributionSummaryBase, kind: z.literal("samples"), tables: z.array(z.string()) }),
]);

export type PluginContributionSummary = z.infer<typeof pluginContributionSummarySchema>;

export const bundledPluginSummarySchema = z.object({
  actions: z.array(pluginActionSummarySchema),
  category: pluginCategorySchema,
  contributions: z.array(pluginContributionSummarySchema),
  description: z.string(),
  icon: iconNameSchema,
  id: z.string(),
  name: z.string(),
  origin: z.literal("bundled"),
  settings: z.object({ schema: jsonObjectSchema, values: jsonObjectSchema }),
  status: pluginStatusSchema,
  tier: pluginTierSchema,
});

export type BundledPluginSummary = z.infer<typeof bundledPluginSummarySchema>;

export const pluginSummarySchema = z.discriminatedUnion("origin", [
  bundledPluginSummarySchema,
  workspacePluginSummarySchema,
]);

export type PluginSummary = z.infer<typeof pluginSummarySchema>;

export const pluginDetailSchema = z.discriminatedUnion("origin", [
  bundledPluginSummarySchema,
  workspacePluginDetailSchema,
]);

export type PluginDetail = z.infer<typeof pluginDetailSchema>;

export const isBundled = (plugin: PluginSummary): plugin is BundledPluginSummary =>
  plugin.origin === "bundled";

/** Each profile the workspace's plugins add, by the `<pluginId>/<id>` a thread, an automation or `/mcp?profile=` takes. */
export const pickableProfiles = (plugins: readonly PluginSummary[]) =>
  plugins.flatMap((plugin) =>
    plugin.origin === "workspace"
      ? plugin.profiles.map((profile) => ({
          description: profile.description ?? null,
          id: `${plugin.id}/${profile.id}`,
          plugin: plugin.name,
          pluginId: plugin.id,
          title: profile.title,
        }))
      : [],
  );

export type PickableProfile = ReturnType<typeof pickableProfiles>[number];
