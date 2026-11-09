import { z } from "zod";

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

export const workspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** The role of the person the call acts for (an API key's creator or an app's grantor, now). */
  role: memberRoleSchema,
  slug: z.string(),
});
export type Workspace = z.infer<typeof workspaceSchema>;

/** The workspace a call acts in, and how much it holds (its activity is `activity.list`). */
export const workspaceSummarySchema = z.object({
  dataSourceCount: z.number(),
  objectCount: z.number(),
  workspace: workspaceSchema,
});
export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>;

/** A workspace the caller belongs to (`workspace.list`); its pages are at `/<slug>`. */
export const workspaceMembershipSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: memberRoleSchema,
  slug: z.string(),
});
export type WorkspaceMembership = z.infer<typeof workspaceMembershipSchema>;

export const workspaceListSchema = z.object({
  /** Sorted by name. */
  workspaces: z.array(workspaceMembershipSchema),
});
export type WorkspaceList = z.infer<typeof workspaceListSchema>;

/** A member as the team page shows them, with what the viewer may do to them. */
export const workspaceMemberSchema = z.object({
  /**
   * The viewer may change this member's role and remove them (`workspace.updateMemberRole` and
   * `workspace.removeMember` allow it).
   */
  canManage: z.boolean(),
  /** How the team procedures name the member. */
  email: z.string(),
  /** The membership id. */
  id: z.string(),
  isYou: z.boolean(),
  /** ISO timestamp. */
  joinedAt: z.string(),
  name: z.string(),
  role: memberRoleSchema,
  userId: z.string(),
});
export type WorkspaceMember = z.infer<typeof workspaceMemberSchema>;

export const workspaceMembersSchema = z.object({
  /** Roles the viewer may give: an owner any, an admin admin or member, a member none. */
  assignableRoles: z.array(memberRoleSchema),
  /** Owners and admins invite. */
  canInvite: z.boolean(),
  /** False only for the workspace's last owner. */
  canLeave: z.boolean(),
  /** Owners, then admins, then members; by name within each. */
  members: z.array(workspaceMemberSchema),
  viewerRole: memberRoleSchema,
});
export type WorkspaceMembers = z.infer<typeof workspaceMembersSchema>;

/** An invitation still waiting for an answer (`workspace.invitations`). */
export const pendingInvitationSchema = z.object({
  /** ISO timestamp. */
  createdAt: z.string(),
  /** How the team procedures name the invitation. */
  email: z.string(),
  /** Past its expiry: it can't be accepted, but can be sent again. */
  expired: z.boolean(),
  /** ISO timestamp. */
  expiresAt: z.string(),
  /**
   * What accepts it: its link is `/invite/<id>`. Only owners and admins, with the admin scope,
   * read it.
   */
  id: z.string(),
  inviterName: z.string(),
  role: invitedRoleSchema,
});
export type PendingInvitation = z.infer<typeof pendingInvitationSchema>;

/** What `workspace.invite` answers: the invitation, new or sent again. */
export const sentInvitationSchema = z.object({ invitation: pendingInvitationSchema });
export type SentInvitation = z.infer<typeof sentInvitationSchema>;

export const pendingInvitationsSchema = z.object({
  /** Newest first. */
  invitations: z.array(pendingInvitationSchema),
});
export type PendingInvitations = z.infer<typeof pendingInvitationsSchema>;

export const INVITATION_STATUSES = [
  "pending",
  "expired",
  "accepted",
  "canceled",
  "rejected",
] as const;
const invitationStatusSchema = z.enum(INVITATION_STATUSES);
export type InvitationStatus = z.infer<typeof invitationStatusSchema>;

/**
 * An invitation as its link's page shows it to whoever opens it signed in. It names the
 * workspace and the inviter, but never the full invited address or anyone's ids (the workspace's
 * own id only to someone already in it).
 */
export const invitationDetailsSchema = z.object({
  /** The viewer already belongs to the workspace. */
  alreadyMember: z.boolean(),
  /** ISO timestamp. */
  expiresAt: z.string(),
  /** The invitation was sent to the viewer's address (compared case-insensitively). */
  forYou: z.boolean(),
  id: z.string(),
  /** The invited address, masked: its first letter, then `•••@` and the domain. */
  invitedEmailHint: z.string(),
  /**
   * The inviter's address, for the invitation's recipient while it is pending, once the inviter
   * verified it (the invitation email then shows it too); null otherwise.
   */
  inviterEmail: z.string().nullable(),
  inviterName: z.string(),
  role: invitedRoleSchema,
  /** `expired` when still pending past its expiry. */
  status: invitationStatusSchema,
  workspaceName: z.string(),
  /** The workspace's slug, only for a viewer already in it (to open it); null otherwise. */
  workspaceSlug: z.string().nullable(),
});
export type InvitationDetails = z.infer<typeof invitationDetailsSchema>;

export const invitationIdInput = z.object({ id: z.string().trim().min(1).max(200) });

/** Longest email address (RFC 5321's path limit). */
export const EMAIL_MAX_LENGTH = 254;

/** An address, trimmed and lowercased: how members, invitations and the waitlist name people. */
export const emailSchema = z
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
