/**
 * Reads and writes of `plugin_installation` for the runtime: whether a plugin is on, its settings
 * and the secret envelope of a plugin in a workspace. A workspace without a row for a plugin has
 * nothing stored: the plugin follows its tier (on) until an admin turns it off.
 *
 * On/off is `isEnabled`: a core plugin always; a default one unless an admin turned it off.
 * Readiness (keys, AI) is a separate question (`readiness.ts`) and never decides availability.
 */
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { pluginInstallation } from "@repo/db/drizzle-schema";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";

import type { DbExecutor } from "../crm/db-executor";
import type { PluginRegistry } from "./registry";
import { getPluginRegistry } from "./registry";

export interface InstallationState {
  /** Null: follows the tier (never written for core). */
  enabled: boolean | null;
  /** AES-GCM envelope of the secret map, or null. */
  secrets: string | null;
  settings: JsonObject;
}

type InstallationRow = typeof pluginInstallation.$inferSelect;

const NOTHING_STORED: InstallationState = { enabled: null, secrets: null, settings: {} };

const stateOf = (row: InstallationRow | undefined): InstallationState =>
  row ? { enabled: row.enabled, secrets: row.secrets, settings: row.settings } : NOTHING_STORED;

/** Whether the plugin is on: core always, a default plugin unless an admin turned it off. */
export const isEnabled = (manifest: PluginManifest, installation: InstallationState) =>
  manifest.tier === "core" || (installation.enabled ?? true);

/** Whether its on/off is still the tier's default (nobody turned it on or off here). */
export const followsDefault = (manifest: PluginManifest, installation: InstallationState) =>
  manifest.tier === "core" || installation.enabled === null;

/** One plugin's state in a workspace. */
export const loadInstallation = async (
  organizationId: string,
  pluginId: string,
): Promise<InstallationState> =>
  stateOf(await db.query.pluginInstallation.findFirst({ where: { organizationId, pluginId } }));

/** Every plugin's state in a workspace, read in one query: the state of the plugin named. */
export const loadInstallations = async (
  organizationId: string,
  executor: DbExecutor = db,
): Promise<(pluginId: string) => InstallationState> => {
  const rows = await executor.query.pluginInstallation.findMany({ where: { organizationId } });
  const byPlugin = new Map(rows.map((row) => [row.pluginId, row]));
  return (pluginId) => stateOf(byPlugin.get(pluginId));
};

/** The plugins that are on in the workspace (core always; readiness ignored). */
export const enabledPluginIds = async (
  organizationId: string,
  registry: PluginRegistry = getPluginRegistry(),
  executor: DbExecutor = db,
): Promise<ReadonlySet<string>> => {
  const installationOf = await loadInstallations(organizationId, executor);
  return new Set(
    [...registry.plugins.values()]
      .filter(({ manifest }) => isEnabled(manifest, installationOf(manifest.id)))
      .map(({ manifest }) => manifest.id),
  );
};

/** Whether `pluginId` is on for the workspace (false for unknown plugins; core without a read). */
export const isPluginEnabled = async (
  organizationId: string,
  pluginId: string,
  registry: PluginRegistry = getPluginRegistry(),
) => {
  const plugin = registry.plugins.get(pluginId);
  if (!plugin) {
    return false;
  }
  return (
    plugin.manifest.tier === "core" ||
    isEnabled(plugin.manifest, await loadInstallation(organizationId, pluginId))
  );
};

/**
 * Locks the plugin's row for an update inside `tx`, creating it first if the workspace has none:
 * with nothing stored, so a plugin nobody turned on or off still follows its tier.
 */
export const lockInstallation = async (
  tx: DbExecutor,
  organizationId: string,
  pluginId: string,
): Promise<InstallationState> => {
  await tx
    .insert(pluginInstallation)
    .values({ organizationId, pluginId })
    .onConflictDoNothing({
      target: [pluginInstallation.organizationId, pluginInstallation.pluginId],
    });
  const [row] = await tx
    .select()
    .from(pluginInstallation)
    .where(
      and(
        eq(pluginInstallation.organizationId, organizationId),
        eq(pluginInstallation.pluginId, pluginId),
      ),
    )
    .for("update");
  return stateOf(row);
};

/** Writes a plugin's state (the row must exist: lock it first). */
export const saveInstallation = async (
  tx: DbExecutor,
  organizationId: string,
  pluginId: string,
  state: InstallationState,
) => {
  await tx
    .update(pluginInstallation)
    .set({ enabled: state.enabled, secrets: state.secrets, settings: state.settings })
    .where(
      and(
        eq(pluginInstallation.organizationId, organizationId),
        eq(pluginInstallation.pluginId, pluginId),
      ),
    );
};
