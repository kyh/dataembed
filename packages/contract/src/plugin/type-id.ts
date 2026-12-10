import { z } from "zod";

export const pluginIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/u)
  .max(60)
  .refine((id) => !id.startsWith("ws-"), "ws- starts a workspace plugin's id");

/** The `ws-` prefix keeps it apart from every bundled plugin's. */
export const workspacePluginIdSchema = z
  .string()
  .regex(/^ws-[a-z][a-z0-9-]{0,56}$/u, "Expected ws- and kebab-case, at most 60 characters");

export const pluginTierSchema = z.enum(["core", "default"]);

export type PluginTier = z.infer<typeof pluginTierSchema>;

export const CONTRIBUTION_KINDS = ["dataSourceTypes", "panels", "samples", "viewTypes"] as const;

export type ContributionKind = (typeof CONTRIBUTION_KINDS)[number];

const TYPE_KINDS = ["dataSourceTypes", "viewTypes"] as const satisfies readonly ContributionKind[];

export type TypeKind = (typeof TYPE_KINDS)[number];

export const localIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_-]*$/u)
  .max(60);

export const qualifiedIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*\/[a-z][a-z0-9_-]*$/u, "Expected <pluginId>/<id>")
  .max(121);

export const profileRefSchema = qualifiedIdSchema.describe(
  "An agent profile, <pluginId>/<id>, as plugins_list gives its plugin's profiles",
);

export const typeIdSchema = z.union([localIdSchema, qualifiedIdSchema]);

const isTypeKind = (kind: ContributionKind): kind is TypeKind =>
  TYPE_KINDS.some((typeKind) => typeKind === kind);

export const contributionId = (
  plugin: { id: string; tier: PluginTier },
  kind: ContributionKind,
  localId: string,
) => (plugin.tier === "core" && isTypeKind(kind) ? localId : `${plugin.id}/${localId}`);
