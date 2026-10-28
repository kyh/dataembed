/**
 * The email sent when someone is invited to a workspace (`sendInvitationEmail`, by
 * `workspace.invite`).
 * It never fails the invitation: the team page shows the invitation's link either way, so a
 * missing email key in production, or a provider failure, is logged and the invite stands.
 *
 * The workspace's and the inviter's names are written by people other than the recipient, and
 * the email comes from our domain, so a name must not read as the email's own words or work as a
 * link. The subject names no one; the body shows each name on a line labelled as what it is
 * ("Workspace name:", "Invited by:"), kept to one line and capped (`displayName`), without
 * invisible characters to hide a link's shape, without quotation marks to close early, and with
 * link-shaped text defanged ("https[://]evil[.]example") so mail clients don't link it
 * (`inertName`). The inviter's address is shown next to their name only once they verified it:
 * anyone can sign up as ceo@victim.example.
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
  /** The inviter's address, shown next to their name when verified. */
  inviterEmail: string;
  /** Whether the inviter verified their address (an unverified one could be anyone's). */
  inviterEmailVerified: boolean;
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

/**
 * Characters that render as nothing (joiners, variation selectors, tag characters, the combining
 * grapheme joiner and the like): a name keeps them for its script or emoji, but between "https:"
 * and "//", or around a dot, they would hide a link from the defanging below and not from a mail
 * client. The email doesn't need them.
 */
const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu;
/** Full stops other than ".": full-width, ideographic, half-width ideographic, one-dot leader. */
const OTHER_FULL_STOPS = /[\uFF0E\u3002\uFF61\u2024]/gu;
/** Double quotation marks and guillemets: a name could close the email's own quote with one. */
const QUOTATION_MARKS = /["“”„‟«»‹›]/gu;
/** A full stop between two characters that aren't spaces, as in a domain name ("evil.example"). */
const INNER_DOT = /(?<=\S)\.(?=\S)/gu;

/**
 * A name someone else wrote, as the email shows it: one line, capped (`displayName`), without
 * invisible characters or quotation marks, other full stops read as ".", and link-shaped text
 * defanged so no mail client links it ("://" reads "[://]", a dot between two characters "[.]").
 * "O'Brien" and "Acme Inc." stay as they are.
 */
export const inertName = (text: string, max: number) =>
  displayName(text, max)
    .replace(DEFAULT_IGNORABLE, "")
    .replace(OTHER_FULL_STOPS, ".")
    .replace(QUOTATION_MARKS, "")
    .replaceAll("://", "[://]")
    .replace(INNER_DOT, "[.]");

/** Who invited, as the email names them: their address only once they verified it. */
const inviterOf = (invite: WorkspaceInvitation) => {
  const name = inertName(invite.inviterName, PERSON_NAME_MAX_LENGTH);
  return invite.inviterEmailVerified
    ? `${name} (${displayName(invite.inviterEmail, EMAIL_MAX_LENGTH)})`
    : name;
};

/** The subject names no one: no name someone else wrote is in it. */
export const INVITATION_EMAIL_SUBJECT = "You're invited to a workspace on Dataembed";

export const invitationEmailText = (invite: WorkspaceInvitation, link: string) =>
  `You're invited to join a workspace on Dataembed as ${roleLabel(invite.role)}.

Workspace name: ${inertName(invite.workspaceName, WORKSPACE_NAME_MAX_LENGTH)}
Invited by: ${inviterOf(invite)}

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
