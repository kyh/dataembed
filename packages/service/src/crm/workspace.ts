/** The workspace home: who you are in it, what it holds, and recent record activity. */
import type { WorkspaceRole, WorkspaceSummary } from "@repo/contract/workspace/workspace-contract";
import { and, count, desc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, dataSource, recordEvent } from "@repo/db/drizzle-schema";
import { z } from "zod";

import type { WorkspaceContext } from "../workspace/workspace-context";
import { ensureWorkspace } from "./bootstrap";
import { notFound } from "./errors";

const ACTIVITY_LIMIT = 20;
const memberRoleSchema = z.enum(["owner", "admin", "member"]);

const roleOf = async (workspace: WorkspaceContext): Promise<WorkspaceRole> => {
  if (workspace.actor.type === "api_key" || workspace.userId === null) {
    return "api_key";
  }
  const membership = await db.query.member.findFirst({
    columns: { role: true },
    where: { organizationId: workspace.organizationId, userId: workspace.userId },
  });
  const parsed = memberRoleSchema.safeParse(membership?.role);
  return parsed.success ? parsed.data : "member";
};

const countOf = async (rows: Promise<{ total: number }[]>) => {
  const [row] = await rows;
  return row?.total ?? 0;
};

/** The active workspace, bootstrapping it on first use. */
export const getWorkspaceSummary = async (
  workspace: WorkspaceContext,
): Promise<WorkspaceSummary> => {
  const { organizationId } = workspace;
  await ensureWorkspace(organizationId);
  const [organization, role, objectCount, dataSourceCount, activity] = await Promise.all([
    db.query.organization.findFirst({ where: { id: organizationId } }),
    roleOf(workspace),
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
    db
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
      .where(eq(recordEvent.organizationId, organizationId))
      .orderBy(desc(recordEvent.createdAt))
      .limit(ACTIVITY_LIMIT),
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
    workspace: { id: organization.id, name: organization.name, role, slug: organization.slug },
  };
};
