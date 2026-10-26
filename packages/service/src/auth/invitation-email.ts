/**
 * The email better-auth sends when someone is invited to a workspace (`sendInvitationEmail`).
 * It never fails the invitation: the team page shows the invitation's link either way, so a
 * missing email key in production, or a provider failure, is logged and the invite stands.
 *
 * The workspace's and the inviter's names are written by people other than the recipient, so
 * they are quoted, kept to one line and capped (`displayName`), and the inviter's address is
 * shown next to their name: a name can't pass for the email's own words or another sender.
 */
import {
  displayName,
  PERSON_NAME_MAX_LENGTH,
  WORKSPACE_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";

import { env } from "../env";
import { sendEmail } from "./send-email";

/** How long an invitation can be accepted, in seconds. */
export const INVITATION_EXPIRES_IN_SECONDS = 7 * 24 * 3600;

export interface WorkspaceInvitation {
  /** The invited address. */
  email: string;
  /** The invitation id; its link is `/invite/<id>`. */
  id: string;
  /** The inviter's address, shown next to their name. */
  inviterEmail: string;
  inviterName: string;
  role: string;
  workspaceName: string;
}

/** The page that shows and accepts an invitation. */
export const invitationLink = (baseUrl: string, id: string) =>
  `${baseUrl}/invite/${encodeURIComponent(id)}`;

/** Longest email address (RFC 5321's path limit). */
const EMAIL_MAX_LENGTH = 254;

const roleLabel = (role: string) => (role === "admin" ? "an admin" : "a member");

/** The workspace's name as the email quotes it: one line, capped. */
const quotedWorkspace = (invite: WorkspaceInvitation) =>
  `“${displayName(invite.workspaceName, WORKSPACE_NAME_MAX_LENGTH)}”`;

export const invitationEmailSubject = (invite: WorkspaceInvitation) =>
  `Join ${quotedWorkspace(invite)} on Dataembed`;

export const invitationEmailText = (invite: WorkspaceInvitation, link: string) =>
  `${displayName(invite.inviterName, PERSON_NAME_MAX_LENGTH)} (${displayName(invite.inviterEmail, EMAIL_MAX_LENGTH)}) invited you to join ${quotedWorkspace(invite)} on Dataembed as ${roleLabel(invite.role)}.

Accept the invitation:

${link}

The link expires in 7 days. If you weren't expecting this, you can ignore this email.`;

/**
 * Emails the invitation's link. With no email key in production nothing is sent (the link is
 * only on the team page); in development `sendEmail` logs the message instead.
 */
export const sendInvitationEmail = async (invite: WorkspaceInvitation, baseUrl: string) => {
  if (!env.RESEND_API_KEY && process.env.NODE_ENV === "production") {
    console.warn(
      `[auth] invitation ${invite.id}: no email sent (RESEND_API_KEY is unset); the team page shows its link`,
    );
    return;
  }
  try {
    await sendEmail({
      subject: invitationEmailSubject(invite),
      text: invitationEmailText(invite, invitationLink(baseUrl, invite.id)),
      to: invite.email,
    });
  } catch (error) {
    console.error(`[auth] sending invitation ${invite.id} failed; it stands`, error);
  }
};
