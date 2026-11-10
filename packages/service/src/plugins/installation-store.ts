// No row means nothing stored: the plugin follows its tier. What a stored value means is
// `availability.ts`'s.
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { pluginInstallation } from "@repo/db/drizzle-schema";

import type { DbExecutor } from "../crm/db-executor";

export interface InstallationState {
  /** Null: follows the tier (never written for core). */
  enabled: boolean | null;
  settings: JsonObject;
}

type InstallationRow = typeof pluginInstallation.$inferSelect;

const NOTHING_STORED: InstallationState = { enabled: null, settings: {} };

const stateOf = (row: InstallationRow | undefined): InstallationState =>
  row ? { enabled: row.enabled, settings: row.settings } : NOTHING_STORED;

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
    .set({ enabled: state.enabled, settings: state.settings })
    .where(
      and(
        eq(pluginInstallation.organizationId, organizationId),
        eq(pluginInstallation.pluginId, pluginId),
      ),
    );
};
