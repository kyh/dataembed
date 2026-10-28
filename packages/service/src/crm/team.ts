/**
 * The workspace and its team, on better-auth's organization tables (`organization`, `member`,
 * `invitation`, the session's active workspace), for the team page, the workspace menu and agents
 * alike: the `workspace.*` procedures are the one way to change them (better-auth's own
 * organization endpoints are disabled). Who may call what is each procedure's access
 * (`@repo/contract/workspace/workspace-contract`); the rules that depend on the input live here:
 * - an invitation grants admin or member, never owner, and never to an address already in the
 *   workspace; inviting an address again renews its pending invitation (an expired one is replaced
 *   by a new one, with a new link), so the workspace keeps one per address;
 * - only an owner gives, changes or takes the owner role, and nobody changes their own role or
 *   removes themselves (that is leaving); the only owner can't leave;
 * - a person is a member once; accepting an invitation is for its recipient, and cancels the
 *   workspace's other pending invitations to that address;
 * - when a membership ends (removed, or left), the person's API keys and connected apps' grants
 *   in the workspace are revoked with it, and its pending invitations to their address are
 *   cancelled, so they come back only through a new invitation;
 * - deleting a workspace needs its name typed back (`confirmsWorkspaceName`), and drops its
 *   managed schema once the rows are gone (customer databases are untouched).
 * Each change runs in a transaction that first locks the workspace's row (`lockTeam`), and reads
 * the acting person's role again under it, so concurrent changes can't leave a workspace without
 * an owner or act on a role that was just taken away. Every query names the caller's workspace:
 * a member or invitation of another one is NOT_FOUND.
 *
 * Names are one line (`storableWorkspaceName`); they are shown as stored.
 */
import { randomBytes, randomUUID } from "node:crypto";

import {
  collapseDisplayText,
  confirmsWorkspaceName,
  displayName,
  hasVisibleText,
  WORKSPACE_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import type {
  InvitationDetails,
  InvitationStatus,
  InvitedRole,
  InviteInput,
  MemberRole,
  PendingInvitation,
  PendingInvitations,
  UpdateMemberRoleInput,
  WorkspaceList,
  WorkspaceMember,
  WorkspaceMembers,
  WorkspaceMembership,
} from "@repo/contract/workspace/workspace-schema";
import { INVITATION_STATUSES } from "@repo/contract/workspace/workspace-schema";
import type { Workspace } from "@repo/contract/workspace/workspace-contract";
import type { SQL } from "@repo/db";
import { and, asc, count, desc, eq, gt, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import {
  invitation,
  member,
  organization,
  session as sessionTable,
  user,
} from "@repo/db/drizzle-schema-auth";

import { revokeKeysMadeBy } from "../api-keys/api-keys";
import { APP_URL } from "../auth/app-url";
import { INVITATION_EXPIRES_IN_SECONDS, sendInvitationEmail } from "../auth/invitation-email";
import { ensurePersonalMembership } from "../auth/personal-workspace";
import { createManagedSchemaManager } from "../datasource/managed/schema-manager";
import { revokeMemberGrants } from "../oauth/connected-apps";
import { isWorkspaceMember } from "../workspace/membership";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId, strongestRole } from "../workspace/workspace-context";
import { closeDataSourcePool } from "./adapters";
import type { DbExecutor, DbTransaction } from "./db-executor";
import type { DataSourceRow } from "./dto";
import { badRequest, forbidden, isUniqueViolation, notFound } from "./errors";
import { randomSlugSuffix, workspaceSlug } from "./workspace-slug";

/** Owners first, then admins, then members. */
const ROLE_ORDER: Record<MemberRole, number> = { admin: 1, member: 2, owner: 0 };

/** The role an invitation grants (owner invitations are refused when created). */
const invitedRole = (role: string | null): InvitedRole =>
  strongestRole(role) === "admin" ? "admin" : "member";

const isAdmin = (role: MemberRole) => role === "owner" || role === "admin";

const ASSIGNABLE_ROLES: Record<MemberRole, MemberRole[]> = {
  admin: ["admin", "member"],
  member: [],
  owner: ["owner", "admin", "member"],
};

/** A person's workspaces, by name, marking `currentOrganizationId` (the one their session acts in). */
export const listWorkspaces = async (
  userId: string,
  currentOrganizationId: string,
): Promise<WorkspaceList> => {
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
      current: row.id === currentOrganizationId,
      id: row.id,
      name: row.name,
      role: strongestRole(row.role),
      slug: row.slug,
    })),
  };
};

const byRoleThenName = (a: WorkspaceMember, b: WorkspaceMember) =>
  ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
  a.name.localeCompare(b.name) ||
  a.id.localeCompare(b.id);

/**
 * The workspace's members. The viewer is the person the call acts for (an API key's creator).
 * What they may do is what the team procedures allow: owners and admins manage others, only an
 * owner manages an owner, nobody manages themselves here, and the last owner can't leave.
 */
export const listMembers = async (workspace: WorkspaceContext): Promise<WorkspaceMembers> => {
  const viewerId = workspace.userId;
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
      isAdmin(viewerRole) && !isYou && (role !== "owner" || viewerRole === "owner");
    return {
      canChangeRole: manageable,
      canRemove: manageable,
      email: row.email,
      id: row.id,
      isYou,
      joinedAt: row.joinedAt.toISOString(),
      name: row.name,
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

type InvitationRow = typeof invitation.$inferSelect;

const toPendingInvitation = (
  row: InvitationRow,
  inviterName: string,
  now: number,
): PendingInvitation => ({
  createdAt: row.createdAt.toISOString(),
  email: row.email,
  expired: row.expiresAt.getTime() <= now,
  expiresAt: row.expiresAt.toISOString(),
  id: row.id,
  inviterName,
  role: invitedRole(row.role),
});

/** The workspace's invitations still waiting for an answer (expired ones included). */
export const listPendingInvitations = async (
  workspace: WorkspaceContext,
): Promise<PendingInvitations> => {
  const rows = await db
    .select({ invitation, inviterName: user.name })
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
    invitations: rows.map((row) => toPendingInvitation(row.invitation, row.inviterName, now)),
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
    inviterName: row.inviterName,
    role: invitedRole(row.role),
    status,
    workspaceId: alreadyMember ? row.organizationId : null,
    workspaceName: row.workspaceName,
  };
};

/**
 * A workspace name as stored: on one line (`collapseDisplayText`); BAD_REQUEST when that leaves it
 * with nothing visible (only joiners, say: `hasVisibleText`) or longer than
 * `WORKSPACE_NAME_MAX_LENGTH`.
 */
export const storableWorkspaceName = (name: string) => {
  const normalized = collapseDisplayText(name);
  if (!hasVisibleText(normalized) || normalized.length > WORKSPACE_NAME_MAX_LENGTH) {
    throw badRequest(`Workspace names must be 1 to ${WORKSPACE_NAME_MAX_LENGTH} characters.`);
  }
  return normalized;
};

/** Who a workspace is made for: its first owner. */
export interface WorkspaceCreator {
  id: string;
  name: string;
}

/** Attempts at a free slug before giving up: another workspace can take one between two. */
const SLUG_ATTEMPTS = 3;

/**
 * Creates a workspace owned by `creator`: the workspace and the membership in one transaction. A
 * slug another workspace took meanwhile is tried again with a new suffix. Its first
 * `workspace.get` sets up its managed schema (`ensureWorkspace`).
 */
export const createWorkspace = async (creator: WorkspaceCreator, name: string) => {
  const stored = storableWorkspaceName(name);
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await db.transaction(async (tx) => {
        const now = new Date();
        const [created] = await tx
          .insert(organization)
          .values({
            createdAt: now,
            id: randomUUID(),
            name: stored,
            slug: workspaceSlug(stored, randomSlugSuffix()),
          })
          .returning({ id: organization.id, name: organization.name, slug: organization.slug });
        if (!created) {
          throw new Error("The workspace could not be created.");
        }
        await tx.insert(member).values({
          createdAt: now,
          id: randomUUID(),
          organizationId: created.id,
          role: "owner",
          userId: creator.id,
        });
        return created;
      });
    } catch (error) {
      if (attempt < SLUG_ATTEMPTS && isUniqueViolation(error)) {
        continue;
      }
      throw error;
    }
  }
};

const PERSONAL_SUFFIX = "'s workspace";

/**
 * "Ada Lovelace" → "Ada Lovelace's workspace"; a name with nothing visible gets "My workspace".
 * On one line and within the name limit (a long name is cut), so it is always storable.
 */
export const personalWorkspaceName = (personName: string) => {
  const name = displayName(personName, WORKSPACE_NAME_MAX_LENGTH - PERSONAL_SUFFIX.length);
  return hasVisibleText(name) ? `${name}${PERSONAL_SUFFIX}` : "My workspace";
};

/** The workspace sign-up makes for a new person. */
export const createPersonalWorkspace = (person: WorkspaceCreator) =>
  createWorkspace(person, personalWorkspaceName(person.name));

/**
 * The membership of someone left without any workspace (theirs was deleted, or they were removed
 * from every one): a new personal workspace, like the one sign-up makes. One per person even under
 * concurrent requests, and nobody waits for it holding an app-pool connection (see
 * `personal-workspace.ts`); someone who has a membership by then just gets their oldest one.
 */
export const ensurePersonalWorkspace = (person: WorkspaceCreator) =>
  ensurePersonalMembership(person.id, () => createPersonalWorkspace(person));

/** A signed-in person acting on their own account: who they are, and the session they act in. */
export interface SignedInPerson {
  email: string;
  id: string;
  name: string;
  /** The browser session whose workspace a switch, a new workspace or a joined one becomes. */
  sessionId: string;
}

/** Makes `organizationId` the workspace the session acts in. */
const setSessionWorkspace = async (
  executor: DbExecutor,
  sessionId: string,
  organizationId: string,
) => {
  await executor
    .update(sessionTable)
    .set({ activeOrganizationId: organizationId })
    .where(eq(sessionTable.id, sessionId));
};

/** The workspace a session now acts in, as the workspace menu lists it. */
const currentMembership = (
  workspace: { id: string; name: string; slug: string },
  role: MemberRole,
): WorkspaceMembership => ({
  current: true,
  id: workspace.id,
  name: workspace.name,
  role,
  slug: workspace.slug,
});

/** Creates a workspace the person owns, and makes it their session's. */
export const createOwnWorkspace = async (
  person: SignedInPerson,
  name: string,
): Promise<{ workspace: WorkspaceMembership }> => {
  const created = await createWorkspace(person, name);
  await setSessionWorkspace(db, person.sessionId, created.id);
  return { workspace: currentMembership(created, "owner") };
};

/** Makes another of the person's workspaces their session's; NOT_FOUND for one they aren't in. */
export const switchWorkspace = async (
  person: SignedInPerson,
  organizationId: string,
): Promise<{ workspace: WorkspaceMembership }> => {
  const [joined] = await db
    .select({
      id: organization.id,
      name: organization.name,
      role: member.role,
      slug: organization.slug,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(and(eq(member.userId, person.id), eq(member.organizationId, organizationId)))
    .limit(1);
  if (!joined) {
    throw notFound("You're not a member of that workspace.");
  }
  await setSessionWorkspace(db, person.sessionId, joined.id);
  return { workspace: currentMembership(joined, strongestRole(joined.role)) };
};

/**
 * Locks the workspace's row for the transaction, so team changes to one workspace (and renaming
 * or deleting it) run one at a time. `FOR NO KEY UPDATE`: rows that only reference the workspace
 * (records' activity, keys, members joining) are still written meanwhile. NOT_FOUND once the
 * workspace is gone.
 */
const lockTeam = async (tx: DbTransaction, organizationId: string) => {
  const [locked] = await tx
    .select({ id: organization.id, name: organization.name, slug: organization.slug })
    .from(organization)
    .where(eq(organization.id, organizationId))
    .for("no key update");
  if (!locked) {
    throw notFound("This workspace no longer exists.");
  }
  return locked;
};

/** A membership as the team changes act on it. */
interface TeamMember {
  email: string;
  memberId: string;
  role: MemberRole;
  userId: string;
}

/** The workspace's membership matching `which`, if any. */
const findTeamMember = async (
  tx: DbTransaction,
  organizationId: string,
  which: SQL,
): Promise<TeamMember | null> => {
  const [row] = await tx
    .select({ email: user.email, memberId: member.id, role: member.role, userId: member.userId })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(and(eq(member.organizationId, organizationId), which))
    .limit(1);
  return row ? { ...row, role: strongestRole(row.role) } : null;
};

const byEmail = (email: string) => eq(sql`lower(${user.email})`, email.toLowerCase());

/**
 * The acting person's membership, read under the team lock: their role now, whatever it was when
 * the call was authorized.
 */
const actingMember = async (tx: DbTransaction, workspace: WorkspaceContext) => {
  const acting = await findTeamMember(
    tx,
    workspace.organizationId,
    eq(member.userId, actingPersonId(workspace)),
  );
  if (!acting) {
    throw forbidden("You're no longer a member of this workspace.");
  }
  return acting;
};

/** `actingMember`, who must be an owner or an admin now. */
const managingMember = async (tx: DbTransaction, workspace: WorkspaceContext) => {
  const acting = await actingMember(tx, workspace);
  if (!isAdmin(acting.role)) {
    throw forbidden("Only workspace owners and admins can do this. Ask an owner or admin.");
  }
  return acting;
};

const memberByEmail = async (tx: DbTransaction, organizationId: string, email: string) => {
  const found = await findTeamMember(tx, organizationId, byEmail(email));
  if (!found) {
    throw notFound(`${email} isn't a member of this workspace.`);
  }
  return found;
};

const ownerCount = async (tx: DbTransaction, organizationId: string) => {
  const rows = await tx
    .select({ role: member.role })
    .from(member)
    .where(eq(member.organizationId, organizationId));
  return rows.filter((row) => strongestRole(row.role) === "owner").length;
};

/** The workspace's pending invitations to `email` (case-insensitively), expired ones included. */
const pendingInvitationsTo = (organizationId: string, email: string) =>
  and(
    eq(invitation.organizationId, organizationId),
    eq(sql`lower(${invitation.email})`, email.toLowerCase()),
    eq(invitation.status, "pending"),
  );

/**
 * Ends a membership (a removal, or leaving): the person's API keys and connected apps' grants in
 * the workspace are revoked with it, and its pending invitations to their address are cancelled,
 * so they come back only through a new one. Accepting cancels the others, but one left pending
 * would let them rejoin without anyone asking.
 */
const endMembership = async (tx: DbTransaction, organizationId: string, ending: TeamMember) => {
  await tx
    .delete(member)
    .where(and(eq(member.organizationId, organizationId), eq(member.id, ending.memberId)));
  await revokeKeysMadeBy(tx, organizationId, ending.userId);
  await revokeMemberGrants(tx, organizationId, ending.userId);
  await tx
    .update(invitation)
    .set({ status: "canceled" })
    .where(pendingInvitationsTo(organizationId, ending.email));
};

/**
 * Gives a member another role. Only an owner gives or takes the owner role, so a workspace keeps
 * an owner: the one who demotes an owner is another. Nobody changes their own role.
 */
export const updateMemberRole = async (
  workspace: WorkspaceContext,
  input: UpdateMemberRoleInput,
): Promise<{ member: WorkspaceMember }> => {
  await db.transaction(async (tx) => {
    await lockTeam(tx, workspace.organizationId);
    const acting = await managingMember(tx, workspace);
    const target = await memberByEmail(tx, workspace.organizationId, input.email);
    if (target.userId === acting.userId) {
      throw forbidden("Nobody changes their own role: another owner or admin does.");
    }
    if ((target.role === "owner" || input.role === "owner") && acting.role !== "owner") {
      throw forbidden("Only an owner gives or takes the owner role.");
    }
    await tx
      .update(member)
      .set({ role: input.role })
      .where(
        and(eq(member.organizationId, workspace.organizationId), eq(member.id, target.memberId)),
      );
  });
  const team = await listMembers(workspace);
  const updated = team.members.find((row) => row.email.toLowerCase() === input.email.toLowerCase());
  if (!updated) {
    throw notFound(`${input.email} isn't a member of this workspace.`);
  }
  return { member: updated };
};

/**
 * Removes a member: they lose access at once, with their API keys and connected apps
 * (`endMembership`). Only an owner removes an owner; nobody removes themselves (that is leaving).
 */
export const removeMember = async (
  workspace: WorkspaceContext,
  email: string,
): Promise<{ removed: true }> => {
  await db.transaction(async (tx) => {
    await lockTeam(tx, workspace.organizationId);
    const acting = await managingMember(tx, workspace);
    const target = await memberByEmail(tx, workspace.organizationId, email);
    if (target.userId === acting.userId) {
      throw forbidden("Nobody removes themselves: leave the workspace instead.");
    }
    if (target.role === "owner" && acting.role !== "owner") {
      throw forbidden("Only an owner removes an owner.");
    }
    await endMembership(tx, workspace.organizationId, target);
  });
  return { removed: true };
};

/**
 * Ends the acting person's own membership, with their API keys and connected apps
 * (`endMembership`), the credential making the call included: it was authorized already, so it
 * gets this answer. The only owner can't leave.
 */
export const leaveWorkspace = async (workspace: WorkspaceContext): Promise<{ left: true }> => {
  await db.transaction(async (tx) => {
    await lockTeam(tx, workspace.organizationId);
    const leaving = await actingMember(tx, workspace);
    if (leaving.role === "owner" && (await ownerCount(tx, workspace.organizationId)) <= 1) {
      throw badRequest(
        "You're the workspace's only owner. Make someone else an owner before you leave, or delete the workspace.",
      );
    }
    await endMembership(tx, workspace.organizationId, leaving);
  });
  return { left: true };
};

const INVITATION_TTL_MS = INVITATION_EXPIRES_IN_SECONDS * 1000;
/** Unexpired invitations a workspace may have waiting at once. */
const MAX_OPEN_INVITATIONS = 100;
/** Members a workspace may have. */
const MAX_MEMBERS = 100;

/** An invitation's id accepts it (its link is `/invite/<id>`): 192 random bits. */
const newInvitationId = () => randomBytes(24).toString("base64url");

/** A new invitation, unless the workspace has as many open ones as it may. */
const insertInvitation = async (
  tx: DbTransaction,
  values: Omit<typeof invitation.$inferInsert, "createdAt" | "id" | "status">,
  now: Date,
) => {
  const [open] = await tx
    .select({ total: count() })
    .from(invitation)
    .where(
      and(
        eq(invitation.organizationId, values.organizationId),
        eq(invitation.status, "pending"),
        gt(invitation.expiresAt, now),
      ),
    );
  if ((open?.total ?? 0) >= MAX_OPEN_INVITATIONS) {
    throw badRequest(
      `A workspace can have at most ${MAX_OPEN_INVITATIONS} open invitations. Revoke one first.`,
    );
  }
  const [created] = await tx
    .insert(invitation)
    .values({ ...values, createdAt: now, id: newInvitationId(), status: "pending" })
    .returning();
  return created;
};

/**
 * Invites an address as an admin or a member, and emails it the link. An address with a pending
 * invitation gets that one again, for another full term and with the role given (an expired one is
 * cancelled for a new one, with a new link), so the workspace keeps one per address. An address
 * that belongs to a member is refused. The email never fails the invitation (see
 * `invitation-email.ts`).
 */
export const inviteMember = async (
  workspace: WorkspaceContext,
  input: InviteInput,
): Promise<{ invitation: PendingInvitation }> => {
  const email = input.email.toLowerCase();
  const sent = await db.transaction(async (tx) => {
    const team = await lockTeam(tx, workspace.organizationId);
    const inviter = await managingMember(tx, workspace);
    if (await findTeamMember(tx, workspace.organizationId, byEmail(email))) {
      throw badRequest(`${email} is already a member of this workspace.`);
    }
    const now = new Date();
    const pending = await tx
      .select()
      .from(invitation)
      .where(pendingInvitationsTo(workspace.organizationId, email));
    const live = pending.find((row) => row.expiresAt > now);
    const lapsed = pending.filter((row) => row !== live).map((row) => row.id);
    if (lapsed.length > 0) {
      await tx.update(invitation).set({ status: "canceled" }).where(inArray(invitation.id, lapsed));
    }
    const term = {
      expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
      inviterId: inviter.userId,
      role: input.role,
    };
    const [saved] = live
      ? await tx.update(invitation).set(term).where(eq(invitation.id, live.id)).returning()
      : [
          await insertInvitation(
            tx,
            { ...term, email, organizationId: workspace.organizationId },
            now,
          ),
        ];
    const [person] = await tx
      .select({ email: user.email, emailVerified: user.emailVerified, name: user.name })
      .from(user)
      .where(eq(user.id, inviter.userId));
    if (!saved || !person) {
      throw new Error("The invitation could not be saved.");
    }
    return { invitation: saved, inviter: person, workspaceName: team.name };
  });
  await sendInvitationEmail(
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
  );
  return { invitation: toPendingInvitation(sent.invitation, sent.inviter.name, Date.now()) };
};

/** Revokes the pending invitation to an address: its link stops working. */
export const revokeInvitation = async (
  workspace: WorkspaceContext,
  email: string,
): Promise<{ revoked: true }> => {
  const revoked = await db.transaction(async (tx) => {
    await lockTeam(tx, workspace.organizationId);
    await managingMember(tx, workspace);
    return await tx
      .update(invitation)
      .set({ status: "canceled" })
      .where(pendingInvitationsTo(workspace.organizationId, email))
      .returning({ id: invitation.id });
  });
  if (revoked.length === 0) {
    throw notFound(`No invitation to ${email} is waiting for an answer.`);
  }
  return { revoked: true };
};

/** Renames the workspace (`storableWorkspaceName`). */
export const renameWorkspace = async (
  workspace: WorkspaceContext,
  name: string,
): Promise<{ workspace: Workspace }> => {
  const stored = storableWorkspaceName(name);
  return await db.transaction(async (tx) => {
    const team = await lockTeam(tx, workspace.organizationId);
    const acting = await managingMember(tx, workspace);
    await tx
      .update(organization)
      .set({ name: stored })
      .where(eq(organization.id, workspace.organizationId));
    return { workspace: { id: team.id, name: stored, role: acting.role, slug: team.slug } };
  });
};

const schemaManager = createManagedSchemaManager();

/**
 * After a workspace was deleted: drops its managed schema and forgets its connected sources' pools
 * (they drain after the response). Failures are logged; the workspace is gone either way.
 */
const tearDownSources = async (sources: readonly DataSourceRow[]) => {
  for (const source of sources) {
    if (source.kind === "managed" && source.managedSchema) {
      try {
        await schemaManager.dropSchema(source.managedSchema);
      } catch (error) {
        console.error("[team] dropping the managed schema of a deleted workspace", error);
      }
    } else {
      closeDataSourcePool(source);
    }
  }
};

/**
 * Deletes the workspace when `confirmName` is its name (`confirmsWorkspaceName`), and only by an
 * owner now: its rows go in one transaction (everything a workspace has cascades from it), then
 * its managed schema is dropped. Customer databases are untouched.
 */
export const deleteWorkspace = async (
  workspace: WorkspaceContext,
  confirmName: string,
): Promise<{ deleted: true }> => {
  const sources = await db.transaction(async (tx) => {
    const team = await lockTeam(tx, workspace.organizationId);
    const acting = await actingMember(tx, workspace);
    if (acting.role !== "owner") {
      throw forbidden("Only a workspace owner can delete it.");
    }
    if (!confirmsWorkspaceName(confirmName, team.name)) {
      throw badRequest(
        `confirmName must be the workspace's name, "${collapseDisplayText(team.name)}". Nothing was deleted.`,
      );
    }
    const rows = await tx.query.dataSource.findMany({
      where: { organizationId: workspace.organizationId },
    });
    await tx.delete(organization).where(eq(organization.id, workspace.organizationId));
    return rows;
  });
  await tearDownSources(sources);
  return { deleted: true };
};

/** Why an invitation that is no longer open can't be answered. */
const CLOSED_INVITATION: Record<Exclude<InvitationStatus, "pending">, string> = {
  accepted: "This invitation was already accepted.",
  canceled: "This invitation was revoked. Ask for a new one.",
  expired: "This invitation expired. Ask for a new one.",
  rejected: "This invitation was declined. Ask for a new one.",
};

/**
 * The invitation `invitationId`, read under its workspace's team lock: NOT_FOUND when unknown,
 * FORBIDDEN unless it was sent to the person's address, BAD_REQUEST unless it is still open.
 */
const openInvitationFor = async (
  tx: DbTransaction,
  person: SignedInPerson,
  invitationId: string,
) => {
  const [found] = await tx
    .select({ organizationId: invitation.organizationId })
    .from(invitation)
    .where(eq(invitation.id, invitationId));
  if (!found) {
    throw notFound("This invitation doesn't exist. Ask for a new link.");
  }
  const team = await lockTeam(tx, found.organizationId);
  const [row] = await tx.select().from(invitation).where(eq(invitation.id, invitationId));
  if (!row) {
    throw notFound("This invitation doesn't exist. Ask for a new link.");
  }
  if (row.email.toLowerCase() !== person.email.toLowerCase()) {
    throw forbidden(
      "This invitation was sent to another address. Sign in with that account to answer it.",
    );
  }
  const status = statusOf(row.status, row.expiresAt, new Date());
  if (status !== "pending") {
    throw badRequest(CLOSED_INVITATION[status]);
  }
  return { invitation: row, team };
};

/**
 * Joins the workspace an invitation to the person's address is for, with the role it grants, and
 * makes it their session's. Someone already in it is refused (a person is a member once), and
 * the workspace's other pending invitations to that address are cancelled.
 */
export const acceptInvitation = async (
  person: SignedInPerson,
  invitationId: string,
): Promise<{ workspace: WorkspaceMembership }> =>
  await db.transaction(async (tx) => {
    const { invitation: accepted, team } = await openInvitationFor(tx, person, invitationId);
    const { organizationId } = accepted;
    if (await findTeamMember(tx, organizationId, eq(member.userId, person.id))) {
      throw badRequest("You're already a member of this workspace.");
    }
    const [members] = await tx
      .select({ total: count() })
      .from(member)
      .where(eq(member.organizationId, organizationId));
    if ((members?.total ?? 0) >= MAX_MEMBERS) {
      throw badRequest(`A workspace can have at most ${MAX_MEMBERS} members.`);
    }
    const role = invitedRole(accepted.role);
    await tx.insert(member).values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId,
      role,
      userId: person.id,
    });
    await tx.update(invitation).set({ status: "accepted" }).where(eq(invitation.id, accepted.id));
    await tx
      .update(invitation)
      .set({ status: "canceled" })
      .where(pendingInvitationsTo(organizationId, accepted.email));
    await setSessionWorkspace(tx, person.sessionId, organizationId);
    return { workspace: currentMembership(team, role) };
  });

/** Turns down an invitation to the person's address: its link stops working. */
export const declineInvitation = async (
  person: SignedInPerson,
  invitationId: string,
): Promise<{ declined: true }> => {
  await db.transaction(async (tx) => {
    const { invitation: declined } = await openInvitationFor(tx, person, invitationId);
    await tx.update(invitation).set({ status: "rejected" }).where(eq(invitation.id, declined.id));
  });
  return { declined: true };
};
