/**
 * Per-workspace plugin enablement. A workspace without an installation row for a plugin (one
 * added after the workspace was bootstrapped) gets the manifest's `defaultEnabled`.
 */
import { db } from "@repo/db/drizzle-client";
import { pluginInstallation } from "@repo/db/drizzle-schema";

import type { DbExecutor } from "../crm/db-executor";
import { getPlugin, listPluginManifests } from "./registry";

/** Whether `pluginId` is on for the workspace (false for unknown plugins). */
export const isPluginEnabled = async (organizationId: string, pluginId: string) => {
  const plugin = getPlugin(pluginId);
  if (!plugin) {
    return false;
  }
  const row = await db.query.pluginInstallation.findFirst({
    columns: { enabled: true },
    where: { organizationId, pluginId },
  });
  return row ? row.enabled : plugin.manifest.defaultEnabled;
};

/** Creates an installation row per plugin (enabled per manifest), keeping existing rows. */
export const installDefaultPlugins = async (executor: DbExecutor, organizationId: string) => {
  const manifests = listPluginManifests();
  if (manifests.length === 0) {
    return;
  }
  await executor
    .insert(pluginInstallation)
    .values(
      manifests.map((manifest) => ({
        enabled: manifest.defaultEnabled,
        organizationId,
        pluginId: manifest.id,
      })),
    )
    .onConflictDoNothing({
      target: [pluginInstallation.organizationId, pluginInstallation.pluginId],
    });
};
