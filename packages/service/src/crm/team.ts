/**
 * Team and workspace reads for the team page and the workspace switcher: the caller's
 * workspaces, the active workspace's members (with what the viewer may do to each, mirroring
 * better-auth's own checks), its pending invitations, and an invitation as its link shows it.
 * Changes go through better-auth's organization endpoints, which enforce the same rules.
 *
 * Names are shown as `displayName` keeps them (one line, no invisible characters, capped), also
 * those stored before names were normalized on write; one stored with nothing visible in it shows
 * the workspace's slug, or the person's email local part.
 */
import type {
  InvitationDetails,
  InvitationStatus,
  InvitedRole,
  MemberRole,
  PendingInvitations,
  WorkspaceList,
  WorkspaceMember,
  WorkspaceMembers,
} from "@repo/contract/workspace/workspace-schema";
import {
  displayName,
  emailLocalPart,
  hasVisibleText,
  PERSON_NAME_MAX_LENGTH,
  WORKSPACE_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import { INVITATION_STATUSES, memberRoleSchema } from "@repo/contract/workspace/workspace-schema";
import { and, asc, desc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { invitation, member, organization, user } from "@repo/db/drizzle-schema-auth";

import { isWorkspaceMember } from "../workspace/membership";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertAdmin, assertPerson } from "../workspace/workspace-context";
import { notFound } from "./errors";

const ROLE_RANK: Record<MemberRole, number> = { admin: 1, member: 2, owner: 0 };

/** A better-auth role value (possibly a comma-separated list) as its strongest role. */
export const strongestRole = (role: string | null | undefined): MemberRole => {
  let strongest: MemberRole = "member";
  for (const part of (role ?? "").split(",")) {
    const parsed = memberRoleSchema.safeParse(part.trim());
    if (parsed.success && ROLE_RANK[parsed.data] < ROLE_RANK[strongest]) {
      strongest = parsed.data;
    }
  }
  return strongest;
};

/** The role an invitation grants (an owner invitation from before they were refused reads as admin). */
const invitedRole = (role: string | null): InvitedRole =>
  strongestRole(role) === "member" ? "member" : "admin";

const isAdmin = (role: MemberRole) => role === "owner" || role === "admin";

/**
 * A person's name as shown (see the module comment); with nothing visible in it, their email's
 * local part, or "Unnamed" when their address isn't to be shown (`email` null).
 */
export const shownPersonName = (name: string, email: string | null) => {
  const shown = displayName(name, PERSON_NAME_MAX_LENGTH);
  if (hasVisibleText(shown)) {
    return shown;
  }
  const local = email === null ? "" : displayName(emailLocalPart(email), PERSON_NAME_MAX_LENGTH);
  return hasVisibleText(local) ? local : "Unnamed";
};

/** A workspace's name as shown (see the module comment); with nothing visible in it, its slug. */
export const shownWorkspaceName = (name: string, slug: string) => {
  const shown = displayName(name, WORKSPACE_NAME_MAX_LENGTH);
  return hasVisibleText(shown) ? shown : displayName(slug, WORKSPACE_NAME_MAX_LENGTH);
};

const ASSIGNABLE_ROLES: Record<MemberRole, MemberRole[]> = {
  admin: ["admin", "member"],
  member: [],
  owner: ["owner", "admin", "member"],
};

/** The signed-in person behind a workspace context (these reads are for people only). */
const viewerOf = (workspace: WorkspaceContext) => {
  assertPerson(workspace);
  return workspace.userId ?? "";
};

/** The caller's workspaces, by name, marking the one their session acts in. */
export const listWorkspaces = async (workspace: WorkspaceContext): Promise<WorkspaceList> => {
  const userId = viewerOf(workspace);
  const rows = await db
    .select({
      id: organization.id,
      name: organization.name,
      role: member.role,
      slug: organization.slug,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId))
    .orderBy(asc(organization.name), asc(organization.id));
  return {
    workspaces: rows.map((row) => ({
      current: row.id === workspace.organizationId,
      id: row.id,
      name: shownWorkspaceName(row.name, row.slug),
      role: strongestRole(row.role),
      slug: row.slug,
    })),
  };
};

const byRoleThenName = (a: WorkspaceMember, b: WorkspaceMember) =>
  ROLE_RANK[a.role] - ROLE_RANK[b.role] || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/**
 * The active workspace's members. What the viewer may do mirrors better-auth's checks: owners
 * and admins manage others, only an owner manages an owner, nobody manages themselves here, and
 * the last owner can be neither demoted, removed nor leave.
 */
export const listMembers = async (workspace: WorkspaceContext): Promise<WorkspaceMembers> => {
  const viewerId = viewerOf(workspace);
  const rows = await db
    .select({
      email: user.email,
      id: member.id,
      joinedAt: member.createdAt,
      name: user.name,
      role: member.role,
      userId: member.userId,
    })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, workspace.organizationId));
  const viewer = rows.find((row) => row.userId === viewerId);
  const viewerRole = strongestRole(viewer?.role ?? workspace.role);
  const owners = rows.filter((row) => strongestRole(row.role) === "owner").length;
  const members = rows.map((row): WorkspaceMember => {
    const role = strongestRole(row.role);
    const isYou = row.userId === viewerId;
    const manageable =
      isAdmin(viewerRole) &&
      !isYou &&
      (role !== "owner" || viewerRole === "owner") &&
      !(role === "owner" && owners <= 1);
    return {
      canChangeRole: manageable,
      canRemove: manageable,
      email: row.email,
      id: row.id,
      isYou,
      joinedAt: row.joinedAt.toISOString(),
      name: shownPersonName(row.name, row.email),
      role,
      userId: row.userId,
    };
  });
  return {
    assignableRoles: [...ASSIGNABLE_ROLES[viewerRole]],
    canInvite: isAdmin(viewerRole),
    canLeave: !(viewerRole === "owner" && owners <= 1),
    members: members.toSorted(byRoleThenName),
    viewerRole,
  };
};

/** The active workspace's invitations still waiting for an answer (expired ones included). */
export const listPendingInvitations = async (
  workspace: WorkspaceContext,
): Promise<PendingInvitations> => {
  assertPerson(workspace);
  assertAdmin(workspace, "see pending invitations");
  const rows = await db
    .select({
      createdAt: invitation.createdAt,
      email: invitation.email,
      expiresAt: invitation.expiresAt,
      id: invitation.id,
      inviterEmail: user.email,
      inviterName: user.name,
      role: invitation.role,
    })
    .from(invitation)
    .innerJoin(user, eq(user.id, invitation.inviterId))
    .where(
      and(
        eq(invitation.organizationId, workspace.organizationId),
        eq(invitation.status, "pending"),
      ),
    )
    .orderBy(desc(invitation.createdAt), asc(invitation.id));
  const now = Date.now();
  return {
    invitations: rows.map((row) => ({
      createdAt: row.createdAt.toISOString(),
      email: row.email,
      expired: row.expiresAt.getTime() <= now,
      expiresAt: row.expiresAt.toISOString(),
      id: row.id,
      inviterName: shownPersonName(row.inviterName, row.inviterEmail),
      role: invitedRole(row.role),
    })),
  };
};

/** `ada@example.com` → `a•••@example.com`: enough to recognize, not enough to learn it. */
export const maskEmail = (email: string) => {
  const at = email.lastIndexOf("@");
  const first = [...email][0] ?? "";
  return at === -1 ? `${first}•••` : `${first}•••@${email.slice(at + 1)}`;
};

const KNOWN_STATUSES: ReadonlySet<string> = new Set(INVITATION_STATUSES);

const isInvitationStatus = (status: string): status is InvitationStatus =>
  KNOWN_STATUSES.has(status);

/** A stored status as shown: pending past its expiry reads `expired`; anything unknown, `canceled`. */
const statusOf = (status: string, expiresAt: Date, now: Date): InvitationStatus => {
  if (status === "pending" && expiresAt <= now) {
    return "expired";
  }
  return isInvitationStatus(status) ? status : "canceled";
};

/** The person opening an invitation link. */
export interface InvitationViewer {
  email: string;
  id: string;
}

/**
 * An invitation as its link shows it to a signed-in person, whichever workspace they are in.
 * NOT_FOUND for an unknown id. Names the workspace and inviter, masks the invited address, and
 * gives the workspace's id only to someone already in it (the page offers to open it). The
 * inviter's address only goes to the invitation's recipient, while it is pending, and only once
 * the inviter verified it (anyone can sign up as someone else's address); null otherwise.
 */
export const getInvitation = async (
  viewer: InvitationViewer,
  invitationId: string,
): Promise<InvitationDetails> => {
  const [row] = await db
    .select({
      email: invitation.email,
      expiresAt: invitation.expiresAt,
      id: invitation.id,
      inviterEmail: user.email,
      inviterEmailVerified: user.emailVerified,
      inviterName: user.name,
      organizationId: invitation.organizationId,
      role: invitation.role,
      status: invitation.status,
      workspaceName: organization.name,
      workspaceSlug: organization.slug,
    })
    .from(invitation)
    .innerJoin(organization, eq(organization.id, invitation.organizationId))
    .innerJoin(user, eq(user.id, invitation.inviterId))
    .where(eq(invitation.id, invitationId))
    .limit(1);
  if (!row) {
    throw notFound("This invitation doesn't exist. Ask for a new link.");
  }
  const alreadyMember = await isWorkspaceMember(row.organizationId, viewer.id);
  const forYou = row.email.toLowerCase() === viewer.email.toLowerCase();
  const status = statusOf(row.status, row.expiresAt, new Date());
  const inviterEmail =
    forYou && status === "pending" && row.inviterEmailVerified ? row.inviterEmail : null;
  return {
    alreadyMember,
    expiresAt: row.expiresAt.toISOString(),
    forYou,
    id: row.id,
    invitedEmailHint: maskEmail(row.email),
    inviterEmail,
    inviterName: shownPersonName(row.inviterName, inviterEmail),
    role: invitedRole(row.role),
    status,
    workspaceId: alreadyMember ? row.organizationId : null,
    workspaceName: shownWorkspaceName(row.workspaceName, row.workspaceSlug),
  };
};
