import {
  collapseDisplayText,
  confirmsWorkspaceName,
  displayName,
  hasVisibleText,
  WORKSPACE_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import { and, asc, eq, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbTransaction } from "@repo/db/drizzle-client";
import { dataSources, objects } from "@repo/db/drizzle-schema";
import { members, workspaces } from "@repo/db/drizzle-schema-auth";

import {
  assertWorkspaceSessionsGone,
  purgeWorkspaceSessions,
  tombstoneSessions,
} from "../agent/retire.ts";
import type { AgentRuntime } from "../agent/runtime.ts";
import { deploymentAgentRuntime } from "../agent/runtime.ts";
import type { DataSourceRow } from "../data-source/data-source-dto.ts";
import { releaseSource } from "../data-source/data-sources.ts";
import { badRequest, forbidden, notFound } from "../errors.ts";
import { loadPluginAvailability } from "../plugin/availability.ts";
import { getPluginRegistry } from "../plugin/registry.ts";
import type { SignedInPerson } from "./membership.ts";
import { actingMember, lockWorkspace, managingMember } from "./membership.ts";
import type { OpenedWorkspace, WorkspaceContext } from "./workspace-context.ts";
import { toWorkspace } from "./workspace-dto.ts";
import { randomSlugSuffix, workspaceSlug } from "./workspace-slug.ts";

export const listWorkspaces = async (userId: string) => {
  const rows = await db
    .select({
      id: workspaces.id,
      name: workspaces.name,
      role: members.role,
      slug: workspaces.slug,
    })
    .from(members)
    .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .where(eq(members.userId, userId))
    .orderBy(asc(workspaces.name), asc(workspaces.id));

  return { workspaces: rows.map((row) => toWorkspace(row, row.role)) };
};

const SLUG_ATTEMPTS = 3;

const insertWorkspace = async (tx: DbTransaction, values: { createdAt: Date; name: string }) => {
  const insertOnce = async () => {
    const [created] = await tx
      .insert(workspaces)
      .values({ ...values, slug: workspaceSlug(values.name, randomSlugSuffix()) })
      .onConflictDoNothing({ target: workspaces.slug })
      .returning({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug });

    return created;
  };

  const insertFrom: (attempt: number) => ReturnType<typeof insertOnce> = async (attempt) => {
    const created = await insertOnce();

    return created !== undefined || attempt === SLUG_ATTEMPTS
      ? created
      : await insertFrom(attempt + 1);
  };

  const created = await insertFrom(1);

  if (created) {
    return created;
  }

  throw new Error("No free slug was found for the workspace.");
};

const createWorkspace = async (creator: Pick<SignedInPerson, "id" | "name">, name: string) =>
  await db.transaction(async (tx) => {
    const now = new Date();
    const workspace = await insertWorkspace(tx, { createdAt: now, name });
    await tx.insert(members).values({
      createdAt: now,
      role: "owner",
      userId: creator.id,
      workspaceId: workspace.id,
    });

    return workspace;
  });

const PERSONAL_SUFFIX = "'s workspace";

const personalWorkspaceName = (personName: string) => {
  const name = displayName(personName, WORKSPACE_NAME_MAX_LENGTH - PERSONAL_SUFFIX.length);

  return hasVisibleText(name) ? `${name}${PERSONAL_SUFFIX}` : "My workspace";
};

export const createPersonalWorkspace = async (person: Pick<SignedInPerson, "id" | "name">) =>
  await createWorkspace(person, personalWorkspaceName(person.name));

export const createOwnWorkspace = async (person: SignedInPerson, name: string) => ({
  workspace: toWorkspace(await createWorkspace(person, name), "owner"),
});

export const setWorkspaceName = async (workspace: WorkspaceContext, name: string) =>
  await db.transaction(async (tx) => {
    const locked = await lockWorkspace(tx, workspace.workspaceId);
    const acting = await managingMember(tx, workspace);
    await tx.update(workspaces).set({ name }).where(eq(workspaces.id, workspace.workspaceId));

    return { workspace: toWorkspace({ ...locked, name }, acting.role) };
  });

const tearDownSources = (sources: readonly DataSourceRow[]) => {
  for (const source of sources) {
    releaseSource(source);
  }
};

const assertMayDelete = async (
  tx: DbTransaction,
  workspace: WorkspaceContext,
  confirmName: string,
) => {
  const locked = await lockWorkspace(tx, workspace.workspaceId, "update");
  const acting = await actingMember(tx, workspace);

  if (acting.role !== "owner") {
    throw forbidden("Only a workspace owner can delete it.");
  }

  if (!confirmsWorkspaceName(confirmName, locked.name)) {
    throw badRequest(
      `confirmName must be the workspace's name, "${collapseDisplayText(locked.name)}". Nothing was deleted.`,
    );
  }
};

export const deleteWorkspace = async (
  workspace: WorkspaceContext,
  confirmName: string,
  agents: AgentRuntime | null = deploymentAgentRuntime(),
) => {
  const { workspaceId } = workspace;
  await db.transaction(async (tx) => {
    await assertMayDelete(tx, workspace, confirmName);
    await tombstoneSessions(tx, { workspaceId });
  });
  await purgeWorkspaceSessions(agents, workspaceId);

  const sources = await db.transaction(async (tx) => {
    await assertMayDelete(tx, workspace, confirmName);
    await assertWorkspaceSessionsGone(tx, agents, workspaceId);
    const rows = await tx.query.dataSources.findMany({ where: { workspaceId } });
    await tx.delete(workspaces).where(eq(workspaces.id, workspaceId));

    return rows;
  });

  tearDownSources(sources);

  return { deleted: true } satisfies { deleted: true };
};

export const getWorkspaceSummary = async (workspace: OpenedWorkspace) => {
  const { workspaceId, role } = workspace;
  const ofWorkspace = eq(dataSources.workspaceId, workspaceId);

  const [row, objectCount, dataSourceCount, ownDataSourceCount, availability] = await Promise.all([
    db.query.workspaces.findFirst({ where: { id: workspaceId } }),
    db.$count(objects, eq(objects.workspaceId, workspaceId)),
    db.$count(dataSources, ofWorkspace),
    db.$count(dataSources, and(ofWorkspace, isNull(dataSources.demoBuiltAt))),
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
    workspace: toWorkspace(row, role),
  };
};
