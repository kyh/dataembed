/**
 * Reads and writes of `plugin_installation` for the runtime: enablement, settings and the secret
 * envelope of a plugin in a workspace. A workspace without a row for a plugin behaves as the
 * manifest's defaults until someone changes something (which stores its row).
 */
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { pluginInstallation } from "@repo/db/drizzle-schema";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";

import type { DbExecutor } from "../crm/db-executor";
import { getPlugin } from "./registry";

export interface InstallationState {
  enabled: boolean;
  /** AES-GCM envelope of the secret map, or null. */
  secrets: string | null;
  settings: JsonObject;
}

type InstallationRow = typeof pluginInstallation.$inferSelect;

const stateOf = (manifest: PluginManifest, row: InstallationRow | undefined): InstallationState =>
  row
    ? { enabled: row.enabled, secrets: row.secrets, settings: row.settings }
    : { enabled: manifest.defaultEnabled, secrets: null, settings: {} };

/** One plugin's state in a workspace. */
export const loadInstallation = async (
  organizationId: string,
  manifest: PluginManifest,
): Promise<InstallationState> => {
  const row = await db.query.pluginInstallation.findFirst({
    where: { organizationId, pluginId: manifest.id },
  });
  return stateOf(manifest, row);
};

/** Whether `pluginId` is on for the workspace (false for unknown plugins). */
export const isPluginEnabled = async (organizationId: string, pluginId: string) => {
  const plugin = getPlugin(pluginId);
  if (!plugin) {
    return false;
  }
  const installation = await loadInstallation(organizationId, plugin.manifest);
  return installation.enabled;
};

/** Every plugin's state in a workspace, read in one query: the state of the plugin given. */
export const loadInstallations = async (
  organizationId: string,
): Promise<(manifest: PluginManifest) => InstallationState> => {
  const rows = await db.query.pluginInstallation.findMany({ where: { organizationId } });
  const byPlugin = new Map(rows.map((row) => [row.pluginId, row]));
  return (manifest) => stateOf(manifest, byPlugin.get(manifest.id));
};

/**
 * Locks the plugin's row for an update inside `tx`, creating it with the manifest's defaults
 * first if the workspace has none.
 */
export const lockInstallation = async (
  tx: DbExecutor,
  organizationId: string,
  manifest: PluginManifest,
): Promise<InstallationState> => {
  await tx
    .insert(pluginInstallation)
    .values({ enabled: manifest.defaultEnabled, organizationId, pluginId: manifest.id })
    .onConflictDoNothing({
      target: [pluginInstallation.organizationId, pluginInstallation.pluginId],
    });
  const [row] = await tx
    .select()
    .from(pluginInstallation)
    .where(
      and(
        eq(pluginInstallation.organizationId, organizationId),
        eq(pluginInstallation.pluginId, manifest.id),
      ),
    )
    .for("update");
  return stateOf(manifest, row);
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
