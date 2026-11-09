// A core plugin's type contributions are bare product vocabulary (`text`, `table`, `postgres`);
// every other contribution id is `<pluginId>/<localId>`.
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

export const CONTRIBUTION_KINDS = [
  "connectionForms",
  "fieldTypes",
  "panels",
  "samples",
  "viewTypes",
] as const;
export type ContributionKind = (typeof CONTRIBUTION_KINDS)[number];

/** Stored in typed columns and named by the host, so a core plugin's are bare. */
export const TYPE_KINDS = [
  "connectionForms",
  "fieldTypes",
  "viewTypes",
] as const satisfies readonly ContributionKind[];
export type TypeKind = (typeof TYPE_KINDS)[number];

export const localIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_-]*$/u)
  .max(60);

export const qualifiedIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*\/[a-z][a-z0-9_-]*$/u, "Expected <pluginId>/<id>")
  .max(121);

export const typeIdSchema = z.union([localIdSchema, qualifiedIdSchema]);

export interface ParsedContributionId {
  localId: string;
  pluginId: string | null;
}

/** The only parser of contribution and type ids. */
export const parseContributionId = (id: string): ParsedContributionId => {
  const slash = id.indexOf("/");
  return slash === -1
    ? { localId: id, pluginId: null }
    : { localId: id.slice(slash + 1), pluginId: id.slice(0, slash) };
};

const isTypeKind = (kind: ContributionKind): kind is TypeKind =>
  TYPE_KINDS.some((typeKind) => typeKind === kind);

export const contributionId = (
  plugin: { id: string; tier: PluginTier },
  kind: ContributionKind,
  localId: string,
): string => (plugin.tier === "core" && isTypeKind(kind) ? localId : `${plugin.id}/${localId}`);
