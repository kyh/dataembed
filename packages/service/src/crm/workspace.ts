/**
 * The workspace home: who you are in it, what it holds, and recent record activity (record
 * activity only for people and for API keys with `records:read`).
 */
import type { WorkspaceRole, WorkspaceSummary } from "@repo/contract/workspace/workspace-contract";
import { and, count, desc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, dataSource, recordEvent } from "@repo/db/drizzle-schema";
import { z } from "zod";

import type { WorkspaceContext } from "../workspace/workspace-context";
import { hasScope } from "../workspace/workspace-context";
import { ensureWorkspace } from "./bootstrap";
import { notFound } from "./errors";

const ACTIVITY_LIMIT = 20;
const memberRoleSchema = z.enum(["owner", "admin", "member"]);
const ROLE_ORDER = ["owner", "admin", "member"] as const;

/** The highest role in a better-auth role value (possibly a comma-separated list). */
const highestRole = (role: string | null | undefined): WorkspaceRole => {
  const roles = new Set(
    (role ?? "").split(",").flatMap((part) => {
      const parsed = memberRoleSchema.safeParse(part.trim());
      return parsed.success ? [parsed.data] : [];
    }),
  );
  return ROLE_ORDER.find((candidate) => roles.has(candidate)) ?? "member";
};

const roleOf = async (workspace: WorkspaceContext): Promise<WorkspaceRole> => {
  if (workspace.actor.type === "api_key" || workspace.userId === null) {
    return "api_key";
  }
  if (workspace.role !== null) {
    return highestRole(workspace.role);
  }
  const membership = await db.query.member.findFirst({
    columns: { role: true },
    where: { organizationId: workspace.organizationId, userId: workspace.userId },
  });
  return highestRole(membership?.role);
};

/** Recent record activity, for people and principals that may read records; else none. */
const recentActivity = async (workspace: WorkspaceContext) => {
  if (workspace.userId === null && !hasScope(workspace, "records:read")) {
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
    .orderBy(desc(recordEvent.createdAt))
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
    workspace: { id: organization.id, name: organization.name, role, slug: organization.slug },
  };
};
