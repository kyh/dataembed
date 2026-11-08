/**
 * Plugin and contribution ids: the one place that says how they are spelled and parsed. A core
 * plugin's type contributions (field types, view types, connection forms) are bare product
 * vocabulary (`text`, `table`, `postgres`); every other contribution id is
 * `<pluginId>/<localId>` (`core-record/fields`, `kanban/board`).
 */
import { z } from "zod";

/** A bundled plugin's id: kebab-case, at most 60 characters, never a workspace plugin's `ws-`. */
export const pluginIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/u)
  .max(60)
  .refine((id) => !id.startsWith("ws-"), "ws- starts a workspace plugin's id");

/**
 * A workspace plugin's id (one a workspace made, not bundled): `ws-` and kebab-case, at most 60
 * characters. The prefix keeps it apart from every bundled plugin's.
 */
export const workspacePluginIdSchema = z
  .string()
  .regex(/^ws-[a-z][a-z0-9-]{0,56}$/u, "Expected ws- and kebab-case, at most 60 characters");

export const pluginTierSchema = z.enum(["core", "default"]);
export type PluginTier = z.infer<typeof pluginTierSchema>;

/** Manifest-declared contribution kinds. */
export const CONTRIBUTION_KINDS = [
  "connectionForms",
  "fieldTypes",
  "panels",
  "samples",
  "viewTypes",
] as const;
export type ContributionKind = (typeof CONTRIBUTION_KINDS)[number];

/**
 * Kinds whose ids are product vocabulary (stored in typed columns, named by the host): a core
 * plugin's are bare.
 */
export const TYPE_KINDS = [
  "connectionForms",
  "fieldTypes",
  "viewTypes",
] as const satisfies readonly ContributionKind[];
export type TypeKind = (typeof TYPE_KINDS)[number];

/** A contribution's id inside its plugin (`board`, `long_text`, `fields`). */
export const localIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_-]*$/u)
  .max(60);

/** `<pluginId>/<localId>`. */
export const qualifiedIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*\/[a-z][a-z0-9_-]*$/u, "Expected <pluginId>/<id>")
  .max(121);

/** A type id as stored (attribute.type, view.type): bare for a core plugin's, `<pluginId>/<id>` otherwise. */
export const typeIdSchema = z.union([localIdSchema, qualifiedIdSchema]);

export interface ParsedContributionId {
  localId: string;
  /** The owning plugin; null for a bare id (a core plugin's; the registry knows which). */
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

/** A contribution's full id: a core plugin's types are bare, all else `<pluginId>/<localId>`. */
export const contributionId = (
  plugin: { id: string; tier: PluginTier },
  kind: ContributionKind,
  localId: string,
): string => (plugin.tier === "core" && isTypeKind(kind) ? localId : `${plugin.id}/${localId}`);
