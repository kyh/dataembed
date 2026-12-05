import { ROLE_RANK } from "@repo/contract/access";
import type { SetMemberRoleInput, WorkspaceMember } from "@repo/contract/member/member-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbTransaction } from "@repo/db/drizzle-client";
import { members, users } from "@repo/db/drizzle-schema-auth";

import { purgeRetired, tombstoneSessions } from "../agent/retire.ts";
import type { AgentRuntime } from "../agent/runtime.ts";
import { deploymentAgentRuntime } from "../agent/runtime.ts";
import { revokeKeysMadeBy } from "../api-key/api-keys.ts";
import { pauseAutomationsMadeBy } from "../automation/automation-runs.ts";
import { revokeMemberConnectedApps } from "../connected-app/connected-apps.ts";
import { notFound } from "../errors.ts";
import { closeInvitations } from "../invitation/invitations.ts";
import type { FoundMember } from "../workspace/membership.ts";
import { actingMember, findMember, lockWorkspace } from "../workspace/membership.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import type { Roster } from "./member-rules.ts";
import {
  actionsOn,
  assertMemberChange,
  credentialRefusals,
  leavePermission,
} from "./member-rules.ts";

const byRoleThenName = (a: WorkspaceMember, b: WorkspaceMember) =>
  ROLE_RANK[b.role] - ROLE_RANK[a.role] || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** The viewer is the person the call acts for (an API key's creator). */
export const listMembers = async (workspace: WorkspaceContext) => {
  const viewerId = workspace.userId;

  const rows = await db
    .select({
      email: users.email,
      id: members.id,
      joinedAt: members.createdAt,
      name: users.name,
      role: members.role,
      userId: members.userId,
    })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.workspaceId, workspace.workspaceId));

  const viewer = rows.find((row) => row.userId === viewerId);
  const viewerRole = viewer?.role ?? workspace.role;

  const roster: Roster = {
    owners: rows.filter((row) => row.role === "owner").length,
    viewer: { role: viewerRole, userId: viewerId },
  };

  const refused = credentialRefusals(workspace);

  const listed = rows.map((row) => ({
    ...actionsOn(roster, row, refused),
    email: row.email,
    id: row.id,
    isYou: row.userId === viewerId,
    joinedAt: row.joinedAt.toISOString(),
    name: row.name,
    role: row.role,
    userId: row.userId,
  }));

  return {
    leave: leavePermission(roster, refused),
    members: listed.toSorted(byRoleThenName),
    viewerRole,
  };
};

const memberByEmail = async (tx: DbTransaction, workspaceId: string, email: string) => {
  const found = await findMember(tx, workspaceId, { email });

  if (!found) {
    throw notFound(`${email} isn't a member of this workspace.`);
  }

  return found;
};

const ownerCount = async (tx: DbTransaction, workspaceId: string) => {
  const rows = await tx
    .select({ role: members.role })
    .from(members)
    .where(eq(members.workspaceId, workspaceId));

  return rows.filter((row) => row.role === "owner").length;
};

const lockedRoster = async (tx: DbTransaction, workspace: WorkspaceContext) => {
  await lockWorkspace(tx, workspace.workspaceId);
  const viewer = await actingMember(tx, workspace);

  return { owners: await ownerCount(tx, workspace.workspaceId), viewer };
};

const endMembership = async (tx: DbTransaction, workspaceId: string, ending: FoundMember) => {
  await tx
    .delete(members)
    .where(and(eq(members.workspaceId, workspaceId), eq(members.id, ending.memberId)));
  await revokeKeysMadeBy(tx, workspaceId, ending.userId);
  await pauseAutomationsMadeBy(tx, workspaceId, ending.userId);
  await revokeMemberConnectedApps(tx, workspaceId, ending.userId);
  await closeInvitations(tx, { email: ending.email, workspaceId }, "revoked");

  return await tombstoneSessions(tx, { userId: ending.userId, workspaceId });
};

export const setMemberRole = async (workspace: WorkspaceContext, input: SetMemberRoleInput) => {
  await db.transaction(async (tx) => {
    const roster = await lockedRoster(tx, workspace);
    const target = await memberByEmail(tx, workspace.workspaceId, input.email);
    assertMemberChange(roster, { kind: "changeRole", target, to: input.role });
    await tx
      .update(members)
      .set({ role: input.role })
      .where(and(eq(members.workspaceId, workspace.workspaceId), eq(members.id, target.memberId)));
  });
  const { members: listed } = await listMembers(workspace);
  const updated = listed.find((row) => row.email.toLowerCase() === input.email.toLowerCase());

  if (!updated) {
    throw notFound(`${input.email} isn't a member of this workspace.`);
  }

  return { member: updated };
};

export const removeMember = async (
  workspace: WorkspaceContext,
  email: string,
  agents: AgentRuntime | null = deploymentAgentRuntime(),
) => {
  const retired = await db.transaction(async (tx) => {
    const roster = await lockedRoster(tx, workspace);
    const target = await memberByEmail(tx, workspace.workspaceId, email);
    assertMemberChange(roster, { kind: "remove", target });

    return await endMembership(tx, workspace.workspaceId, target);
  });

  purgeRetired(agents, retired);

  return { removed: true } satisfies { removed: true };
};

/** The credential making the call goes too: it was authorized already, so it gets this answer. */
export const leaveWorkspace = async (
  workspace: WorkspaceContext,
  agents: AgentRuntime | null = deploymentAgentRuntime(),
) => {
  const retired = await db.transaction(async (tx) => {
    const roster = await lockedRoster(tx, workspace);
    assertMemberChange(roster, { kind: "leave" });

    return await endMembership(tx, workspace.workspaceId, roster.viewer);
  });

  purgeRetired(agents, retired);

  return { left: true } satisfies { left: true };
};
