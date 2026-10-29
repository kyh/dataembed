/**
 * The workspace a call acts in: who you are in it and what it holds. Its activity feed is
 * `records.activity` (`activity.ts`).
 */
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, dataSource } from "@repo/db/drizzle-schema";

import type { WorkspaceContext } from "../workspace/workspace-context";
import { forbidden, notFound } from "./errors";

/** The workspace the call acts in, with its counts. */
export const getWorkspaceSummary = async (
  workspace: WorkspaceContext,
): Promise<WorkspaceSummary> => {
  const { organizationId, role } = workspace;
  if (role === null) {
    throw forbidden("The workspace summary is for its members.");
  }
  const [organization, objectCount, dataSourceCount] = await Promise.all([
    db.query.organization.findFirst({ where: { id: organizationId } }),
    db.$count(crmObject, eq(crmObject.organizationId, organizationId)),
    db.$count(dataSource, eq(dataSource.organizationId, organizationId)),
  ]);
  if (!organization) {
    throw notFound("This workspace no longer exists.");
  }
  return {
    dataSourceCount,
    objectCount,
    workspace: {
      id: organization.id,
      name: organization.name,
      role,
      slug: organization.slug,
    },
  };
};
