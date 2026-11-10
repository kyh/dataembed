// Names here are written by people other than the recipient, in an email from our domain, so a name
// must not read as our words or work as a link: each sits on a labelled line, capped, without
// invisible characters or quotes, link shapes defanged. Sending never fails the invitation.
import {
  displayName,
  PERSON_NAME_MAX_LENGTH,
  WORKSPACE_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import { invitationLink } from "@repo/contract/workspace/workspace-paths";
import type { InvitedRole } from "@repo/contract/workspace/workspace-schema";
import { EMAIL_MAX_LENGTH, roleInSentence } from "@repo/contract/workspace/workspace-schema";

import { env } from "../env";
import { sendEmail } from "./send-email";

const DAY_SECONDS = 24 * 3600;

export const INVITATION_EXPIRES_IN_SECONDS = 7 * DAY_SECONDS;

interface WorkspaceInvitation {
  email: string;
  id: string;
  inviterEmail: string;
  /** Whether the inviter verified their address (an unverified one could be anyone's). */
  inviterEmailVerified: boolean;
  inviterName: string;
  role: InvitedRole;
  workspaceName: string;
}

// Between "https:" and "//", or around a dot, these would hide a link from the defanging below but
// not from a mail client.
const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu;
const OTHER_FULL_STOPS = /[\uFF0E\u3002\uFF61\u2024]/gu;
/** Double quotation marks and guillemets: a name could close the email's own quote with one. */
const QUOTATION_MARKS = /["“”„‟«»‹›]/gu;
const INNER_DOT = /(?<=\S)\.(?=\S)/gu;

export const inertName = (text: string, max: number) =>
  displayName(text, max)
    .replaceAll(DEFAULT_IGNORABLE, "")
    .replaceAll(OTHER_FULL_STOPS, ".")
    .replaceAll(QUOTATION_MARKS, "")
    .replaceAll("://", "[://]")
    .replaceAll(INNER_DOT, "[.]");

const inviterOf = (invite: WorkspaceInvitation) => {
  const name = inertName(invite.inviterName, PERSON_NAME_MAX_LENGTH);
  return invite.inviterEmailVerified
    ? `${name} (${displayName(invite.inviterEmail, EMAIL_MAX_LENGTH)})`
    : name;
};

/** The subject names no one: no name someone else wrote is in it. */
export const INVITATION_EMAIL_SUBJECT = "You're invited to a workspace on Dataembed";

export const invitationEmailText = (invite: WorkspaceInvitation, link: string) =>
  `You're invited to join a workspace on Dataembed as ${roleInSentence(invite.role)}.

Workspace name: ${inertName(invite.workspaceName, WORKSPACE_NAME_MAX_LENGTH)}
Invited by: ${inviterOf(invite)}

Accept the invitation:

${link}

The link expires in ${INVITATION_EXPIRES_IN_SECONDS / DAY_SECONDS} days. If you weren't expecting this, you can ignore this email.`;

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
