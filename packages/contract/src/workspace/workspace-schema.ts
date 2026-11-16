import { z } from "zod";

import { emailDeliverySchema } from "../email-delivery";
import type { WorkspaceNameProblem } from "./display-name";
import {
  collapseDisplayText,
  WORKSPACE_NAME_MAX_LENGTH,
  workspaceNameProblem,
} from "./display-name";

/** A stored role that lists several reads as its strongest. */
export const MEMBER_ROLES = ["owner", "admin", "member"] as const;
export const memberRoleSchema = z.enum(MEMBER_ROLES);
export type MemberRole = z.infer<typeof memberRoleSchema>;

const invitedRoleSchema = memberRoleSchema.exclude(["owner"]);
export type InvitedRole = z.infer<typeof invitedRoleSchema>;

export const roleInSentence = (role: MemberRole) => (role === "member" ? "a member" : `an ${role}`);

export const workspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Of the person the call acts for: an API key's creator or an app's grantor, now. */
  role: memberRoleSchema,
  slug: z.string(),
});
export type Workspace = z.infer<typeof workspaceSchema>;

export const workspaceSummarySchema = z.object({
  dataSourceCount: z.number(),
  objectCount: z.number(),
  /** Bundled plugins beyond core that are on. */
  optionalPluginsOn: z.number(),
  /** Data sources people connected: the sample is not one. */
  ownDataSourceCount: z.number(),
  workspace: workspaceSchema,
});
export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>;

export const workspaceListSchema = z.object({
  /** Sorted by name. */
  workspaces: z.array(workspaceSchema),
});
export type WorkspaceList = z.infer<typeof workspaceListSchema>;

const refusedSchema = z.object({ allowed: z.literal(false), reason: z.string() });

const permitSchema = z.discriminatedUnion("allowed", [
  z.object({ allowed: z.literal(true) }),
  refusedSchema,
]);
export type Permit = z.infer<typeof permitSchema>;

const roleChangeSchema = z.discriminatedUnion("allowed", [
  z.object({
    allowed: z.literal(true),
    /** Strongest first, theirs included: the picker's options. */
    roles: z.array(memberRoleSchema),
  }),
  refusedSchema,
]);

/** What the person the call acts for may do now: by their role, not the credential's scope. */
export const workspaceMemberSchema = z.object({
  changeRole: roleChangeSchema,
  email: z.string(),
  /** The membership id. */
  id: z.string(),
  isYou: z.boolean(),
  joinedAt: z.string(),
  name: z.string(),
  remove: permitSchema,
  role: memberRoleSchema,
  userId: z.string(),
});
export type WorkspaceMember = z.infer<typeof workspaceMemberSchema>;

export const workspaceMembersSchema = z.object({
  leave: permitSchema,
  /** Owners, then admins, then members; by name within each. */
  members: z.array(workspaceMemberSchema),
  viewerRole: memberRoleSchema,
});
export type WorkspaceMembers = z.infer<typeof workspaceMembersSchema>;

/**
 * open → expired when its term ends; open → accepted or declined by the invitee; open or expired →
 * revoked (by an admin, inviting the address again after it expired, the invitee leaving or being
 * removed, or joining through another). accepted, declined and revoked are final.
 */
export const INVITATION_STATUSES = ["open", "expired", "accepted", "declined", "revoked"] as const;
const invitationStatusSchema = z.enum(INVITATION_STATUSES);
export type InvitationStatus = z.infer<typeof invitationStatusSchema>;

const invitationSchema = z.object({
  createdAt: z.string(),
  email: z.string(),
  expiresAt: z.string(),
  /** Its link is `/invite/<id>`, so only owners and admins, with the admin scope, read it. */
  id: z.string(),
  inviterName: z.string(),
  role: invitedRoleSchema,
});

/** Whoever opens `url` joins with its role. */
const openInvitationSchema = invitationSchema.extend({ url: z.string() });

/** An expired one's link is dead, so it has none: inviting the address again sends a new one. */
const pendingInvitationSchema = z.discriminatedUnion("status", [
  openInvitationSchema.extend({ status: z.literal("open") }),
  invitationSchema.extend({ status: z.literal("expired") }),
]);
export type PendingInvitation = z.infer<typeof pendingInvitationSchema>;

/** Just sent, so open: it carries no status. */
export const sentInvitationSchema = z.object({
  emailDelivery: emailDeliverySchema,
  invitation: openInvitationSchema,
});
export type SentInvitation = z.infer<typeof sentInvitationSchema>;

export const pendingInvitationsSchema = z.object({
  /** Newest first. */
  invitations: z.array(pendingInvitationSchema),
});
export type PendingInvitations = z.infer<typeof pendingInvitationsSchema>;

/**
 * Shown to whoever opens the link signed in, so never the full invited address or anyone's ids
 * (the workspace's slug only to someone already in it).
 */
export const invitationDetailsSchema = z.object({
  alreadyMember: z.boolean(),
  expiresAt: z.string(),
  forYou: z.boolean(),
  id: z.string(),
  invitedEmailHint: z.string(),
  /** For the recipient while open, once the inviter verified it; null otherwise. */
  inviterEmail: z.string().nullable(),
  inviterName: z.string(),
  role: invitedRoleSchema,
  status: invitationStatusSchema,
  workspaceName: z.string(),
  workspaceSlug: z.string().nullable(),
});
export type InvitationDetails = z.infer<typeof invitationDetailsSchema>;

export const invitationIdInput = z.object({ id: z.string().trim().min(1).max(200) });

/** RFC 5321's path limit. */
export const EMAIL_MAX_LENGTH = 254;

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(EMAIL_MAX_LENGTH)
  .check(z.email())
  .describe("An email address (compared case-insensitively)");

/** As typed: a name is stored on one line, so it may be typed longer than it is kept. */
const TYPED_NAME_MAX_LENGTH = 200;

const WORKSPACE_NAME_REFUSALS: Record<WorkspaceNameProblem, string> = {
  empty: "A workspace name needs something visible in it",
  "too-long": `A workspace name takes at most ${WORKSPACE_NAME_MAX_LENGTH} characters`,
};

/** The whole rule: it parses to the name as stored, so nothing after it checks or reshapes one. */
const workspaceNameSchema = z
  .string()
  .max(TYPED_NAME_MAX_LENGTH)
  .transform(collapseDisplayText)
  .superRefine((name, ctx) => {
    const problem = workspaceNameProblem(name);
    if (problem !== null) {
      ctx.addIssue({ code: "custom", message: WORKSPACE_NAME_REFUSALS[problem] });
    }
  })
  .describe(
    `The workspace's name: one line of at most ${WORKSPACE_NAME_MAX_LENGTH} characters with something visible in it (whitespace runs become one space)`,
  );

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

export const memberEmailInput = z.object({ email: emailSchema });

export const updateMemberRoleInput = z.object({
  email: emailSchema.describe("The member's address"),
  role: memberRoleSchema.describe("Their new role"),
});
export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleInput>;
