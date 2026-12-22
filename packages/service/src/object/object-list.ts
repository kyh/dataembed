import type { ObjectSummary } from "@repo/contract/object/object-schema";
import { and, asc, count, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSources, fields as fieldTable, objects } from "@repo/db/drizzle-schema";

import { sourceBridgesOf } from "../bridge/bridges.ts";
import { syncSoon } from "../data-source/table-sync.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { forCaller } from "./capabilities.ts";
import { toDataObject } from "./object-dto.ts";

const reachableNow = async <T extends { bridgeId: string | null }>(
  workspaceId: string,
  sources: readonly T[],
) => {
  if (sources.every((source) => source.bridgeId === null)) {
    return sources;
  }

  const bridges = await sourceBridgesOf(workspaceId);

  return sources.filter(
    ({ bridgeId }) => bridgeId === null || bridges.get(bridgeId)?.status.state === "online",
  );
};

/** Lists the objects, syncing as it lists each source due, but one whose bridge isn't online. */
export const listObjects = async (workspace: WorkspaceContext) => {
  const sources = await db
    .select({
      accessMode: dataSources.accessMode,
      bridgeId: dataSources.bridgeId,
      id: dataSources.id,
      introspectedAt: dataSources.introspectedAt,
      syncClaimedAt: dataSources.syncClaimedAt,
      syncFailedAt: dataSources.syncFailedAt,
      workspaceId: dataSources.workspaceId,
    })
    .from(dataSources)
    .where(eq(dataSources.workspaceId, workspace.workspaceId));

  const reachable = await reachableNow(workspace.workspaceId, sources);

  const underWay = await Promise.all(
    reachable.map(async (source) => await syncSoon(source, "listed")),
  );

  const syncing = underWay.some(Boolean);

  const [rows, fieldCounts] = await Promise.all([
    db
      .select()
      .from(objects)
      .where(eq(objects.workspaceId, workspace.workspaceId))
      .orderBy(asc(objects.position), asc(objects.createdAt)),
    db
      .select({ count: count(), objectId: fieldTable.objectId })
      .from(fieldTable)
      .where(and(eq(fieldTable.workspaceId, workspace.workspaceId), eq(fieldTable.hidden, false)))
      .groupBy(fieldTable.objectId),
  ]);

  const accessModes = new Map(sources.map((source) => [source.id, source]));
  const visibleFields = new Map(fieldCounts.map((row) => [row.objectId, row.count]));

  return {
    objects: rows.flatMap((row) => {
      const source = accessModes.get(row.dataSourceId);

      if (!source) {
        return [];
      }

      const listed: ObjectSummary = {
        ...forCaller(workspace, toDataObject(row, source)),
        visibleFieldCount: visibleFields.get(row.id) ?? 0,
      };

      return [listed];
    }),
    syncing,
  };
};
