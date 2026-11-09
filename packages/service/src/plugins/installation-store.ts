// No row means nothing stored: the plugin follows its tier. Readiness (`readiness.ts`) never decides
// whether a plugin is on.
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
  secrets: string | null;
  settings: JsonObject;
}

type InstallationRow = typeof pluginInstallation.$inferSelect;

const NOTHING_STORED: InstallationState = { enabled: null, secrets: null, settings: {} };

const stateOf = (row: InstallationRow | undefined): InstallationState =>
  row ? { enabled: row.enabled, secrets: row.secrets, settings: row.settings } : NOTHING_STORED;

export const isEnabled = (manifest: PluginManifest, installation: InstallationState) =>
  manifest.tier === "core" || (installation.enabled ?? true);

export const followsDefault = (manifest: PluginManifest, installation: InstallationState) =>
  manifest.tier === "core" || installation.enabled === null;

export const loadInstallation = async (
  organizationId: string,
  pluginId: string,
): Promise<InstallationState> =>
  stateOf(await db.query.pluginInstallation.findFirst({ where: { organizationId, pluginId } }));

export const loadInstallations = async (
  organizationId: string,
  executor: DbExecutor = db,
): Promise<(pluginId: string) => InstallationState> => {
  const rows = await executor.query.pluginInstallation.findMany({ where: { organizationId } });
  const byPlugin = new Map(rows.map((row) => [row.pluginId, row]));
  return (pluginId) => stateOf(byPlugin.get(pluginId));
};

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

/** Created with nothing stored, so a plugin nobody turned on or off still follows its tier. */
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
