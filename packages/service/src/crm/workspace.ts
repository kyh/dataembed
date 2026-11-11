import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { and, eq, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, dataSource } from "@repo/db/drizzle-schema";

import { loadPluginAvailability } from "../plugins/availability";
import { getPluginRegistry } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { notFound } from "./errors";
import { workspaceDtoOf } from "./team";

export const getWorkspaceSummary = async (
  workspace: WorkspaceContext,
): Promise<WorkspaceSummary> => {
  const { organizationId, role } = workspace;
  const ofWorkspace = eq(dataSource.organizationId, organizationId);
  const [organization, objectCount, dataSourceCount, ownDataSourceCount, availability] =
    await Promise.all([
      db.query.organization.findFirst({ where: { id: organizationId } }),
      db.$count(crmObject, eq(crmObject.organizationId, organizationId)),
      db.$count(dataSource, ofWorkspace),
      db.$count(dataSource, and(ofWorkspace, isNull(dataSource.sampleBuiltAt))),
      loadPluginAvailability(organizationId),
    ]);
  if (!organization) {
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
    workspace: workspaceDtoOf(organization, role),
  };
};
