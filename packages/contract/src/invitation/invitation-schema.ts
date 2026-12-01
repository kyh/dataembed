import { z } from "zod";

import { emailDeliverySchema } from "../email-delivery.ts";
import { emailSchema } from "../email.ts";
import { memberRoleSchema } from "../member/member-schema.ts";

export const invitedRoleSchema = memberRoleSchema.exclude(["owner"]);

export type InvitedRole = z.infer<typeof invitedRoleSchema>;

/**
 * open → expired when its term ends; open → accepted or declined by the invitee; open or expired →
 * revoked (by an admin, inviting the address again after it expired, the invitee leaving or being
 * removed, or joining through another). accepted, declined and revoked are final.
 */
export const INVITATION_STATUSES = ["open", "expired", "accepted", "declined", "revoked"] as const;
const invitationStatusSchema = z.enum(INVITATION_STATUSES);

export type InvitationStatus = z.infer<typeof invitationStatusSchema>;

/** What a row stores: `pending` reads as open or expired by its `expires_at`. */
export const STORED_INVITATION_STATUSES = ["pending", "accepted", "declined", "revoked"] as const;

const invitationSchema = z.object({
  createdAt: z.string(),
  email: z.string(),
  expiresAt: z.string(),
  id: z.string(),
  inviterName: z.string(),
  role: invitedRoleSchema,
});

const openInvitationSchema = invitationSchema.extend({ url: z.string() });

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
export const invitationDetailSchema = z.object({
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

export type InvitationDetail = z.infer<typeof invitationDetailSchema>;

export const invitationRefInput = z.object({ invitationId: z.uuid() });

export const createInvitationInput = z.object({
  email: emailSchema.describe("The address to invite"),
  role: invitedRoleSchema.describe(
    "The role they join with: admin, member, or viewer (reads everything, changes nothing); never owner",
  ),
});

export type CreateInvitationInput = z.infer<typeof createInvitationInput>;
