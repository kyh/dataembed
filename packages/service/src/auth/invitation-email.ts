/**
 * The email better-auth sends when someone is invited to a workspace (`sendInvitationEmail`).
 * It never fails the invitation: the team page shows the invitation's link either way, so a
 * missing email key in production, or a provider failure, is logged and the invite stands.
 *
 * The workspace's and the inviter's names are written by people other than the recipient, and
 * the email comes from our domain, so a name must not read as the email's own words or work as a
 * link. The subject names no one; the body shows each name on a line labelled as what it is
 * ("Workspace name:", "Invited by:", the inviter's address next to their name), kept to one line
 * and capped (`displayName`), without quotation marks to close early, and with link-shaped text
 * defanged ("https[://]evil[.]example") so mail clients don't link it (`inertName`).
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

/** Double quotation marks and guillemets: a name could close the email's own quote with one. */
const QUOTATION_MARKS = /["“”„‟«»‹›]/gu;
/** A full stop between two letters or digits, as in a domain name ("evil.example"). */
const DOMAIN_DOT = /(?<=[\p{L}\p{N}])\.(?=[\p{L}\p{N}])/gu;

/**
 * A name someone else wrote, as the email shows it: one line, capped (`displayName`), without
 * quotation marks, and with link-shaped text defanged so no mail client links it ("://" reads
 * "[://]", a dot inside a domain "[.]"). "O'Brien" and "Acme Inc." stay as they are.
 */
export const inertName = (text: string, max: number) =>
  displayName(text, max)
    .replace(QUOTATION_MARKS, "")
    .replaceAll("://", "[://]")
    .replace(DOMAIN_DOT, "[.]");

/** The subject names no one: no name someone else wrote is in it. */
export const INVITATION_EMAIL_SUBJECT = "You're invited to a workspace on Dataembed";

export const invitationEmailText = (invite: WorkspaceInvitation, link: string) =>
  `You're invited to join a workspace on Dataembed as ${roleLabel(invite.role)}.

Workspace name: ${inertName(invite.workspaceName, WORKSPACE_NAME_MAX_LENGTH)}
Invited by: ${inertName(invite.inviterName, PERSON_NAME_MAX_LENGTH)} (${displayName(invite.inviterEmail, EMAIL_MAX_LENGTH)})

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
      subject: INVITATION_EMAIL_SUBJECT,
      text: invitationEmailText(invite, invitationLink(baseUrl, invite.id)),
      to: invite.email,
    });
  } catch (error) {
    console.error(`[auth] sending invitation ${invite.id} failed; it stands`, error);
  }
};
