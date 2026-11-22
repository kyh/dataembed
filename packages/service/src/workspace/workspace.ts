import { and, eq, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSources, objects } from "@repo/db/drizzle-schema";

import { loadPluginAvailability } from "../plugin/availability";
import { getPluginRegistry } from "../plugin/registry";
import type { WorkspaceContext } from "./workspace-context";
import { notFound } from "../crm/errors";
import { workspaceDtoOf } from "./team";

export const getWorkspaceSummary = async (workspace: WorkspaceContext) => {
  const { workspaceId, role } = workspace;
  const ofWorkspace = eq(dataSources.workspaceId, workspaceId);

  const [row, objectCount, dataSourceCount, ownDataSourceCount, availability] = await Promise.all([
    db.query.workspaces.findFirst({ where: { id: workspaceId } }),
    db.$count(objects, eq(objects.workspaceId, workspaceId)),
    db.$count(dataSources, ofWorkspace),
    db.$count(dataSources, and(ofWorkspace, isNull(dataSources.sampleBuiltAt))),
    loadPluginAvailability(workspaceId),
  ]);

  if (!row) {
    throw notFound("This workspace no longer exists.");
  }

  const optionalPluginsOn = [...getPluginRegistry().plugins.values()].filter(
    ({ manifest }) => manifest.tier !== "core" && availability.isOn(manifest.id),
  ).length;

  return {
    dataSourceCount,
    objectCount,
    optionalPluginsOn,
    ownDataSourceCount,
    workspace: workspaceDtoOf(row, role),
  };
};
