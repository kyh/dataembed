import { z } from "zod";

/**
 * A person's role in a workspace. better-auth may store a comma-separated list; it reads as its
 * strongest role (owner > admin > member).
 */
export const MEMBER_ROLES = ["owner", "admin", "member"] as const;
export const memberRoleSchema = z.enum(MEMBER_ROLES);
export type MemberRole = z.infer<typeof memberRoleSchema>;

/** The roles an invitation can grant: nobody is invited as an owner. */
export type InvitedRole = Exclude<MemberRole, "owner">;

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
  /** The viewer may change this member's role (mirrors better-auth's own checks). */
  canChangeRole: boolean;
  /** The viewer may remove this member (mirrors better-auth's own checks). */
  canRemove: boolean;
  email: string;
  /** The membership id (what better-auth's member endpoints take). */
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
  email: string;
  /** Past its expiry: it can't be accepted, but can be sent again. */
  expired: boolean;
  /** ISO timestamp. */
  expiresAt: string;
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
export type InvitationIdInput = z.infer<typeof invitationIdInput>;
