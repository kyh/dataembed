import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { and, eq, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, dataSource } from "@repo/db/drizzle-schema";

import { pluginStatusOf } from "../plugins/availability";
import { loadInstallations } from "../plugins/installation-store";
import { getPluginRegistry } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { forbidden, notFound } from "./errors";

export const getWorkspaceSummary = async (
  workspace: WorkspaceContext,
): Promise<WorkspaceSummary> => {
  const { organizationId, role } = workspace;
  if (role === null) {
    throw forbidden("The workspace summary is for its members.");
  }
  const ofWorkspace = eq(dataSource.organizationId, organizationId);
  const [organization, objectCount, dataSourceCount, ownDataSourceCount, installationOf] =
    await Promise.all([
      db.query.organization.findFirst({ where: { id: organizationId } }),
      db.$count(crmObject, eq(crmObject.organizationId, organizationId)),
      db.$count(dataSource, ofWorkspace),
      db.$count(dataSource, and(ofWorkspace, isNull(dataSource.sampleBuiltAt))),
      loadInstallations(organizationId),
    ]);
  if (!organization) {
    throw notFound("This workspace no longer exists.");
  }
  const optionalPluginsOn = [...getPluginRegistry().plugins.values()].filter(
    ({ manifest }) =>
      manifest.tier !== "core" &&
      pluginStatusOf(manifest, installationOf(manifest.id).enabled).state !== "disabled",
  ).length;
  return {
    dataSourceCount,
    objectCount,
    optionalPluginsOn,
    ownDataSourceCount,
    workspace: {
      id: organization.id,
      name: organization.name,
      role,
      slug: organization.slug,
    },
  };
};
