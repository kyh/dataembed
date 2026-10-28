import { z } from "zod";

import type { RecordEventKind } from "../record/record-schema";

/**
 * A person's role in a workspace. A stored role that lists several reads as its strongest
 * (owner > admin > member).
 */
export const MEMBER_ROLES = ["owner", "admin", "member"] as const;
export const memberRoleSchema = z.enum(MEMBER_ROLES);
export type MemberRole = z.infer<typeof memberRoleSchema>;

/** The roles an invitation can grant: nobody is invited as an owner. */
export const invitedRoleSchema = memberRoleSchema.exclude(["owner"]);
export type InvitedRole = z.infer<typeof invitedRoleSchema>;

/** "an admin", "a member": the role in a sentence. */
export const roleInSentence = (role: MemberRole) => (role === "member" ? "a member" : `an ${role}`);

/** The page that shows and accepts an invitation (where signing in or up comes back to). */
export const invitationPath = (invitationId: string): `/${string}` =>
  `/invite/${encodeURIComponent(invitationId)}`;

/** An invitation's link on the app at `origin`: what its email, the team page and agents give. */
export const invitationLink = (origin: string, invitationId: string) =>
  `${origin}${invitationPath(invitationId)}`;

/**
 * Request header the browser sends with the organization id its page was rendered for. A session
 * whose workspace has since changed (the person was removed from that one) gets CONFLICT instead
 * of acting in another workspace; API keys and requests without it are unaffected.
 */
export const WORKSPACE_HEADER = "x-dataembed-workspace";

/**
 * `data.reason` of that CONFLICT (`{ reason: STALE_WORKSPACE_REASON }`), which tells it apart from
 * other CONFLICTs (a taken slug or name, a unique violation): the tab is out of date, and a reload
 * shows the workspace the session acts in now.
 */
export const STALE_WORKSPACE_REASON = "stale-workspace" as const;

/** That CONFLICT's message to a tab whose session moved to another workspace it belongs to. */
export const STALE_TAB_MESSAGE =
  "This tab shows a different workspace than the one you're signed in to now. Reload the page.";

export interface Workspace {
  id: string;
  name: string;
  /** The role of the person the call acts for (an API key's creator or an app's grantor, now). */
  role: MemberRole;
  slug: string;
}

export interface WorkspaceSummary {
  /** Recent record activity across the workspace, newest first; empty without `records:read`. */
  activity: {
    actorName: string;
    createdAt: string;
    /** The activity event's id. */
    id: string;
    kind: RecordEventKind;
    objectId: string;
    objectLabel: string;
    recordId: string;
  }[];
  dataSourceCount: number;
  objectCount: number;
  workspace: Workspace;
}

/** A workspace the caller belongs to (`workspace.list`). */
export interface WorkspaceMembership {
  /** True for the workspace the caller's session acts in now. */
  current: boolean;
  id: string;
  name: string;
  role: MemberRole;
  slug: string;
}

export interface WorkspaceList {
  /** Sorted by name. */
  workspaces: WorkspaceMembership[];
}

/** A member as the team page shows them, with what the viewer may do to them. */
export interface WorkspaceMember {
  /** The viewer may change this member's role (`workspace.updateMemberRole` allows it). */
  canChangeRole: boolean;
  /** The viewer may remove this member (`workspace.removeMember` allows it). */
  canRemove: boolean;
  /** How the team procedures name the member. */
  email: string;
  /** The membership id. */
  id: string;
  isYou: boolean;
  /** ISO timestamp. */
  joinedAt: string;
  name: string;
  role: MemberRole;
  userId: string;
}

export interface WorkspaceMembers {
  /** Roles the viewer may give: an owner any, an admin admin or member, a member none. */
  assignableRoles: MemberRole[];
  /** Owners and admins invite. */
  canInvite: boolean;
  /** False only for the workspace's last owner. */
  canLeave: boolean;
  /** Owners, then admins, then members; by name within each. */
  members: WorkspaceMember[];
  viewerRole: MemberRole;
}

/** An invitation still waiting for an answer (`workspace.invitations`). */
export interface PendingInvitation {
  /** ISO timestamp. */
  createdAt: string;
  /** How the team procedures name the invitation. */
  email: string;
  /** Past its expiry: it can't be accepted, but can be sent again. */
  expired: boolean;
  /** ISO timestamp. */
  expiresAt: string;
  /**
   * What accepts it: its link is `/invite/<id>`. Only owners and admins holding `team:manage`
   * read it.
   */
  id: string;
  inviterName: string;
  role: InvitedRole;
}

export interface PendingInvitations {
  /** Newest first. */
  invitations: PendingInvitation[];
}

export const INVITATION_STATUSES = [
  "pending",
  "expired",
  "accepted",
  "canceled",
  "rejected",
] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/**
 * An invitation as its link's page shows it to whoever opens it signed in. It names the
 * workspace and the inviter, but never the full invited address or anyone's ids (the workspace's
 * own id only to someone already in it).
 */
export interface InvitationDetails {
  /** The viewer already belongs to the workspace. */
  alreadyMember: boolean;
  /** ISO timestamp. */
  expiresAt: string;
  /** The invitation was sent to the viewer's address (compared case-insensitively). */
  forYou: boolean;
  id: string;
  /** The invited address, masked: its first letter, then `•••@` and the domain. */
  invitedEmailHint: string;
  /**
   * The inviter's address, for the invitation's recipient while it is pending, once the inviter
   * verified it (the invitation email then shows it too); null otherwise.
   */
  inviterEmail: string | null;
  inviterName: string;
  role: InvitedRole;
  /** `expired` when still pending past its expiry. */
  status: InvitationStatus;
  /** The workspace's id, only for a viewer already in it (to open it); null otherwise. */
  workspaceId: string | null;
  workspaceName: string;
}

export const invitationIdInput = z.object({ id: z.string().trim().min(1).max(200) });

/** Longest email address (RFC 5321's path limit). */
export const EMAIL_MAX_LENGTH = 254;

/** An address, trimmed and lowercased: how members and invitations are named. */
const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(EMAIL_MAX_LENGTH)
  .check(z.email())
  .describe("An email address (compared case-insensitively)");

/** How long a workspace name may be as typed; it is stored one line and shorter. */
const TYPED_NAME_MAX_LENGTH = 200;

const workspaceNameSchema = z
  .string()
  .min(1)
  .max(TYPED_NAME_MAX_LENGTH)
  .describe(
    "The workspace's name: one line of at most 60 characters with something visible in it (whitespace runs become one space)",
  );

/** A workspace's name: what `workspace.create` names a new one and `workspace.rename` renames to. */
export const workspaceNameInput = z.object({ name: workspaceNameSchema });

/** One of the signed-in person's workspaces, by id. */
export const workspaceIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe("The id of one of the person's workspaces");

export const switchWorkspaceInput = z.object({ id: workspaceIdSchema });

export const deleteWorkspaceInput = z.object({
  confirmName: z
    .string()
    .min(1)
    .max(TYPED_NAME_MAX_LENGTH)
    .describe(
      "The workspace's name exactly as workspace_get shows it, to confirm the deletion (nothing is deleted when it doesn't match)",
    ),
});

export const inviteInput = z.object({
  email: emailSchema.describe("The address to invite"),
  role: invitedRoleSchema.describe("The role they join with: admin or member (never owner)"),
});
export type InviteInput = z.infer<typeof inviteInput>;

/** A member, or the address of a pending invitation, by email. */
export const memberEmailInput = z.object({ email: emailSchema });

export const updateMemberRoleInput = z.object({
  email: emailSchema.describe("The member's address"),
  role: memberRoleSchema.describe("Their new role; only an owner gives or takes the owner role"),
});
export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleInput>;
