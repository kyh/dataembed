import { ROLE_RANK, roleReaches } from "@repo/contract/access";
import type {
  CreateInvitationInput,
  InvitationDetail,
  InvitedRole,
  PendingInvitation,
  PendingInvitations,
  SentInvitation,
} from "@repo/contract/invitation/invitation-schema";
import type {
  MemberRole,
  SetMemberRoleInput,
  WorkspaceMember,
} from "@repo/contract/member/member-schema";
import {
  collapseDisplayText,
  confirmsWorkspaceName,
  displayName,
  hasVisibleText,
  WORKSPACE_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import { invitationLink } from "@repo/contract/workspace/workspace-paths";
import type { SQL } from "@repo/db";
import { and, asc, desc, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbTransaction } from "@repo/db/drizzle-client";
import { invitations, members, users, workspaces } from "@repo/db/drizzle-schema-auth";

import {
  assertWorkspaceSessionsGone,
  purgeRetired,
  purgeWorkspaceSessions,
  tombstoneSessions,
} from "../agent/retire.ts";
import type { AgentRuntime } from "../agent/runtime.ts";
import { deploymentAgentRuntime } from "../agent/runtime.ts";
import { revokeKeysMadeBy } from "../api-key/api-keys.ts";
import { APP_URL } from "../auth/app-url.ts";
import { INVITATION_EXPIRES_IN_SECONDS, invitationEmail } from "../auth/invitation-email.ts";
import { deliverEmail } from "../auth/send-email.ts";
import { revokeMemberConnectedApps } from "../connected-app/connected-apps.ts";
import type { DataSourceRow } from "../data-source/data-source-dto.ts";
import { releaseSource } from "../data-source/data-sources.ts";
import { badRequest, forbidden, notFound } from "../errors.ts";
import {
  addressedTo,
  assertOpen,
  AWAITING_ANSWER,
  awaitingStatusAt,
  closeInvitations,
  invitationStatusAt,
  openAt,
} from "../invitation/invitations.ts";
import { membershipIdOf } from "../workspace/membership.ts";
import { ADMINS_ONLY } from "../workspace/procedure-access.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { toWorkspace } from "../workspace/workspace-dto.ts";
import { randomSlugSuffix, workspaceSlug } from "../workspace/workspace-slug.ts";
import type { Roster } from "./member-rules.ts";
import {
  actionsOn,
  assertMemberChange,
  credentialRefusals,
  leavePermission,
} from "./member-rules.ts";

const invitedRole = (role: InvitedRole | null) => role ?? "member";

export interface SignedInPerson {
  email: string;
  id: string;
  name: string;
}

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

type InvitationRow = typeof invitations.$inferSelect;

const invitationTermOf: (
  row: InvitationRow,
  inviterName: string,
) => SentInvitation["invitation"] = (row: InvitationRow, inviterName: string) => ({
  createdAt: row.createdAt.toISOString(),
  email: row.email,
  expiresAt: row.expiresAt.toISOString(),
  id: row.id,
  inviterName,
  role: invitedRole(row.role),
  url: invitationLink(APP_URL, row.id),
});

export const listPendingInvitations: (
  workspace: WorkspaceContext,
) => Promise<PendingInvitations> = async (workspace: WorkspaceContext) => {
  const rows = await db
    .select({ invitation: invitations, inviterName: users.name })
    .from(invitations)
    .innerJoin(users, eq(users.id, invitations.inviterId))
    .where(and(eq(invitations.workspaceId, workspace.workspaceId), AWAITING_ANSWER))
    .orderBy(desc(invitations.createdAt), asc(invitations.id));

  const now = new Date();

  return {
    invitations: rows.map((row) => {
      const { url, ...term } = invitationTermOf(row.invitation, row.inviterName);

      return (
        awaitingStatusAt(row.invitation.expiresAt, now) === "open"
          ? { ...term, status: "open", url }
          : { ...term, status: "expired" }
      ) satisfies PendingInvitation;
    }),
  };
};

const maskEmail = (email: string) => {
  const at = email.lastIndexOf("@");
  const [first] = new Intl.Segmenter().segment(email);

  const initial = first?.segment ?? "";

  return at === -1 ? `${initial}•••` : `${initial}•••@${email.slice(at + 1)}`;
};

export const getInvitation: (
  viewer: Pick<SignedInPerson, "email" | "id">,
  invitationId: string,
) => Promise<InvitationDetail> = async (
  viewer: Pick<SignedInPerson, "email" | "id">,
  invitationId: string,
) => {
  const [row] = await db
    .select({
      email: invitations.email,
      expiresAt: invitations.expiresAt,
      id: invitations.id,
      inviterEmail: users.email,
      inviterEmailVerified: users.emailVerified,
      inviterName: users.name,
      role: invitations.role,
      status: invitations.status,
      workspaceId: invitations.workspaceId,
      workspaceName: workspaces.name,
      workspaceSlug: workspaces.slug,
    })
    .from(invitations)
    .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId))
    .innerJoin(users, eq(users.id, invitations.inviterId))
    .where(eq(invitations.id, invitationId))
    .limit(1);

  if (!row) {
    throw notFound("This invitation doesn't exist. Ask for a new link.");
  }

  const alreadyMember = (await membershipIdOf(row.workspaceId, viewer.id)) !== null;
  const forYou = row.email.toLowerCase() === viewer.email.toLowerCase();
  const status = invitationStatusAt(row, new Date());

  const inviterEmail =
    forYou && status === "open" && row.inviterEmailVerified ? row.inviterEmail : null;

  return {
    alreadyMember,
    expiresAt: row.expiresAt.toISOString(),
    forYou,
    id: row.id,
    invitedEmailHint: maskEmail(row.email),
    inviterEmail,
    inviterName: row.inviterName,
    role: invitedRole(row.role),
    status,
    workspaceName: row.workspaceName,
    workspaceSlug: alreadyMember ? row.workspaceSlug : null,
  };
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

const lockWorkspace = async (
  tx: DbTransaction,
  workspaceId: string,
  strength: "no key update" | "update" = "no key update",
) => {
  const [locked] = await tx
    .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .for(strength);

  if (!locked) {
    throw notFound("This workspace no longer exists.");
  }

  return locked;
};

interface FoundMember {
  email: string;
  memberId: string;
  role: MemberRole;
  userId: string;
}

const findMember = async (tx: DbTransaction, workspaceId: string, which: SQL) => {
  const [row] = await tx
    .select({
      email: users.email,
      memberId: members.id,
      role: members.role,
      userId: members.userId,
    })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.workspaceId, workspaceId), which))
    .limit(1);

  return row ?? null;
};

const byEmail = (email: string) => eq(sql`lower(${users.email})`, email.toLowerCase());

const actingMember = async (tx: DbTransaction, workspace: WorkspaceContext) => {
  const acting = await findMember(tx, workspace.workspaceId, eq(members.userId, workspace.userId));

  if (!acting) {
    throw forbidden("You're no longer a member of this workspace.");
  }

  return acting;
};

const managingMember = async (tx: DbTransaction, workspace: WorkspaceContext) => {
  const acting = await actingMember(tx, workspace);

  if (!roleReaches(acting.role, "admin")) {
    throw forbidden(ADMINS_ONLY);
  }

  return acting;
};

const memberByEmail = async (tx: DbTransaction, workspaceId: string, email: string) => {
  const found = await findMember(tx, workspaceId, byEmail(email));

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

const INVITATION_TTL_MS = INVITATION_EXPIRES_IN_SECONDS * 1000;
const MAX_OPEN_INVITATIONS = 100;
const MAX_MEMBERS = 100;

const assertRoomForMember = async (tx: DbTransaction, workspaceId: string) => {
  const count = await tx.$count(members, eq(members.workspaceId, workspaceId));

  if (count >= MAX_MEMBERS) {
    throw badRequest(`A workspace can have at most ${MAX_MEMBERS} members.`);
  }
};

const insertInvitation = async (
  tx: DbTransaction,
  values: Omit<typeof invitations.$inferInsert, "createdAt" | "id" | "status">,
  now: Date,
) => {
  const open = await tx.$count(
    invitations,
    and(eq(invitations.workspaceId, values.workspaceId), openAt(now)),
  );

  if (open >= MAX_OPEN_INVITATIONS) {
    throw badRequest(
      `A workspace can have at most ${MAX_OPEN_INVITATIONS} open invitations. Revoke one first.`,
    );
  }

  const [created] = await tx
    .insert(invitations)
    .values({ ...values, createdAt: now })
    .returning();

  return created;
};

/** An open invitation is renewed rather than duplicated, so the workspace keeps one per address. */
export const inviteMember: (
  workspace: WorkspaceContext,
  input: CreateInvitationInput,
) => Promise<SentInvitation> = async (
  workspace: WorkspaceContext,
  input: CreateInvitationInput,
) => {
  const email = input.email.toLowerCase();

  const sent = await db.transaction(async (tx) => {
    const locked = await lockWorkspace(tx, workspace.workspaceId);
    const inviter = await managingMember(tx, workspace);

    if (await findMember(tx, workspace.workspaceId, byEmail(email))) {
      throw badRequest(`${email} is already a member of this workspace.`);
    }

    await assertRoomForMember(tx, workspace.workspaceId);
    const now = new Date();

    const awaiting = await tx
      .select()
      .from(invitations)
      .where(and(addressedTo(workspace.workspaceId, email), AWAITING_ANSWER));

    const live = awaiting.find((row) => awaitingStatusAt(row.expiresAt, now) === "open");
    const lapsed = awaiting.filter((row) => row !== live).map((row) => row.id);
    await closeInvitations(tx, { ids: lapsed }, "revoked");

    const term = {
      expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
      inviterId: inviter.userId,
      role: input.role,
    };

    const [saved] = live
      ? await tx.update(invitations).set(term).where(eq(invitations.id, live.id)).returning()
      : [await insertInvitation(tx, { ...term, email, workspaceId: workspace.workspaceId }, now)];

    const [person] = await tx
      .select({ email: users.email, emailVerified: users.emailVerified, name: users.name })
      .from(users)
      .where(eq(users.id, inviter.userId));

    if (!saved || !person) {
      throw new Error("The invitation could not be saved.");
    }

    return { invitation: saved, inviter: person, workspaceName: locked.name };
  });

  const emailDelivery = await deliverEmail(
    invitationEmail(
      {
        email,
        id: sent.invitation.id,
        inviterEmail: sent.inviter.email,
        inviterEmailVerified: sent.inviter.emailVerified,
        inviterName: sent.inviter.name,
        role: input.role,
        workspaceName: sent.workspaceName,
      },
      APP_URL,
    ),
  );

  return { emailDelivery, invitation: invitationTermOf(sent.invitation, sent.inviter.name) };
};

export const revokeInvitation = async (workspace: WorkspaceContext, email: string) => {
  const revoked = await db.transaction(async (tx) => {
    await lockWorkspace(tx, workspace.workspaceId);
    await managingMember(tx, workspace);

    return await closeInvitations(tx, { email, workspaceId: workspace.workspaceId }, "revoked");
  });

  if (revoked.length === 0) {
    throw notFound(`No invitation to ${email} is waiting for an answer.`);
  }

  return { revoked: true } satisfies { revoked: true };
};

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

const openInvitationFor = async (
  tx: DbTransaction,
  person: SignedInPerson,
  invitationId: string,
) => {
  const [found] = await tx
    .select({ workspaceId: invitations.workspaceId })
    .from(invitations)
    .where(eq(invitations.id, invitationId));

  if (!found) {
    throw notFound("This invitation doesn't exist. Ask for a new link.");
  }

  const workspace = await lockWorkspace(tx, found.workspaceId);
  const [row] = await tx.select().from(invitations).where(eq(invitations.id, invitationId));

  if (!row) {
    throw notFound("This invitation doesn't exist. Ask for a new link.");
  }

  if (row.email.toLowerCase() !== person.email.toLowerCase()) {
    throw forbidden(
      "This invitation was sent to another address. Sign in with that account to answer it.",
    );
  }

  assertOpen(row, new Date());

  return { invitation: row, workspace };
};

export const acceptInvitation = async (person: SignedInPerson, invitationId: string) =>
  await db.transaction(async (tx) => {
    const { invitation: accepted, workspace } = await openInvitationFor(tx, person, invitationId);
    const { workspaceId } = accepted;

    if (await findMember(tx, workspaceId, eq(members.userId, person.id))) {
      throw badRequest("You're already a member of this workspace.");
    }

    await assertRoomForMember(tx, workspaceId);
    const role = invitedRole(accepted.role);
    await tx.insert(members).values({
      createdAt: new Date(),
      role,
      userId: person.id,
      workspaceId,
    });
    await closeInvitations(tx, { ids: [accepted.id] }, "accepted");
    await closeInvitations(tx, { email: accepted.email, workspaceId }, "revoked");

    return { workspace: toWorkspace(workspace, role) };
  });

export const declineInvitation = async (person: SignedInPerson, invitationId: string) => {
  await db.transaction(async (tx) => {
    const { invitation: declined } = await openInvitationFor(tx, person, invitationId);
    await closeInvitations(tx, { ids: [declined.id] }, "declined");
  });

  return { declined: true } satisfies { declined: true };
};
