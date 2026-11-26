import type { JsonObject } from "@repo/contract/value/value-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { pluginInstallations } from "@repo/db/drizzle-schema";

export interface InstallationState {
  /** Null: follows the tier (never written for core). */
  enabled: boolean | null;
  settings: JsonObject;
}

type InstallationRow = typeof pluginInstallations.$inferSelect;

const NOTHING_STORED: InstallationState = { enabled: null, settings: {} };

const stateOf = (row: InstallationRow | undefined) =>
  row ? { enabled: row.enabled, settings: row.settings } : NOTHING_STORED;

export const loadInstallation = async (workspaceId: string, pluginId: string) =>
  stateOf(await db.query.pluginInstallations.findFirst({ where: { pluginId, workspaceId } }));

export const loadInstallations = async (workspaceId: string, executor: DbExecutor = db) => {
  const rows = await executor.query.pluginInstallations.findMany({ where: { workspaceId } });
  const byPlugin = new Map(rows.map((row) => [row.pluginId, row]));

  return ((pluginId) => stateOf(byPlugin.get(pluginId))) satisfies (
    pluginId: string,
  ) => InstallationState;
};

/**
 * Locked while `change` runs, so concurrent writes apply in turn; a throw inside it rolls back. The
 * row is created with nothing stored, so a plugin nobody turned on or off still follows its tier.
 */
export const updateInstallation = async (
  workspaceId: string,
  pluginId: string,
  change: (state: InstallationState) => InstallationState,
) =>
  await db.transaction(async (tx) => {
    const own = and(
      eq(pluginInstallations.workspaceId, workspaceId),
      eq(pluginInstallations.pluginId, pluginId),
    );

    await tx
      .insert(pluginInstallations)
      .values({ pluginId, workspaceId })
      .onConflictDoNothing({
        target: [pluginInstallations.workspaceId, pluginInstallations.pluginId],
      });
    const [row] = await tx.select().from(pluginInstallations).where(own).for("update");
    const next = change(stateOf(row));
    await tx
      .update(pluginInstallations)
      .set({ enabled: next.enabled, settings: next.settings })
      .where(own);

    return next;
  });
