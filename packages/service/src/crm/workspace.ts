/**
 * The workspace home: who you are in it, what it holds, and recent record activity (only for
 * principals that may read records).
 */
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-contract";
import { and, count, desc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, dataSource, recordEvent } from "@repo/db/drizzle-schema";

import type { WorkspaceContext } from "../workspace/workspace-context";
import { hasScope } from "../workspace/workspace-context";
import { ensureWorkspace } from "./bootstrap";
import { forbidden, notFound } from "./errors";

const ACTIVITY_LIMIT = 20;

/** Recent record activity, for principals that may read records (`records:read`); else none. */
const recentActivity = async (workspace: WorkspaceContext) => {
  if (!hasScope(workspace, "records:read")) {
    return [];
  }
  return await db
    .select({
      actor: recordEvent.actor,
      createdAt: recordEvent.createdAt,
      kind: recordEvent.kind,
      objectId: recordEvent.objectId,
      objectLabel: crmObject.labelSingular,
      recordId: recordEvent.recordId,
    })
    .from(recordEvent)
    .innerJoin(
      crmObject,
      and(
        eq(crmObject.organizationId, recordEvent.organizationId),
        eq(crmObject.id, recordEvent.objectId),
      ),
    )
    .where(eq(recordEvent.organizationId, workspace.organizationId))
    .orderBy(desc(recordEvent.seq))
    .limit(ACTIVITY_LIMIT);
};

const countOf = async (rows: Promise<{ total: number }[]>) => {
  const [row] = await rows;
  return row?.total ?? 0;
};

/** The active workspace, bootstrapping it on first use. */
export const getWorkspaceSummary = async (
  workspace: WorkspaceContext,
): Promise<WorkspaceSummary> => {
  const { organizationId, role } = workspace;
  if (role === null) {
    throw forbidden("The workspace summary is for its members.");
  }
  await ensureWorkspace(organizationId);
  const [organization, objectCount, dataSourceCount, activity] = await Promise.all([
    db.query.organization.findFirst({ where: { id: organizationId } }),
    countOf(
      db
        .select({ total: count() })
        .from(crmObject)
        .where(eq(crmObject.organizationId, organizationId)),
    ),
    countOf(
      db
        .select({ total: count() })
        .from(dataSource)
        .where(eq(dataSource.organizationId, organizationId)),
    ),
    recentActivity(workspace),
  ]);
  if (!organization) {
    throw notFound("This workspace no longer exists.");
  }
  return {
    activity: activity.map((event) => ({
      actorName: event.actor.name,
      createdAt: event.createdAt.toISOString(),
      kind: event.kind,
      objectId: event.objectId,
      objectLabel: event.objectLabel,
      recordId: event.recordId,
    })),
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
