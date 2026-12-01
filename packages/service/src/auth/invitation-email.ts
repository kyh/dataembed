import { EMAIL_MAX_LENGTH } from "@repo/contract/email";
import type { InvitedRole } from "@repo/contract/invitation/invitation-schema";
import { roleInSentence } from "@repo/contract/member/member-schema";
import { truncate } from "@repo/contract/text";
import {
  asSeen,
  displayName,
  PERSON_NAME_MAX_LENGTH,
  WORKSPACE_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import { invitationLink } from "@repo/contract/workspace/workspace-paths";

import type { EmailMessage } from "./send-email.ts";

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

const OTHER_FULL_STOPS = /[\uFF0E\u3002\uFF61\u2024]/gu;
const QUOTATION_MARKS = /["“”„‟«»‹›]/gu;
const INNER_DOT = /(?<=\S)\.(?=\S)/gu;

/**
 * Starts from what a reader sees: an unseen character between "https:" and "//", or around a dot,
 * would hide a link from the defanging below but not from a mail client.
 */
export const inertName = (text: string, max: number) =>
  truncate(asSeen(text), max)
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

const INVITATION_EMAIL_SUBJECT = "You're invited to a workspace on Dataembed";

const invitationEmailText = (invite: WorkspaceInvitation, link: string) =>
  `You're invited to join a workspace on Dataembed as ${roleInSentence(invite.role)}.

Workspace name: ${inertName(invite.workspaceName, WORKSPACE_NAME_MAX_LENGTH)}
Invited by: ${inviterOf(invite)}

Accept the invitation:

${link}

The link expires in ${INVITATION_EXPIRES_IN_SECONDS / DAY_SECONDS} days. If you weren't expecting this, you can ignore this email.`;

export const invitationEmail = (invite: WorkspaceInvitation, baseUrl: string) =>
  ({
    label: `invitation ${invite.id}`,
    subject: INVITATION_EMAIL_SUBJECT,
    text: invitationEmailText(invite, invitationLink(baseUrl, invite.id)),
    to: invite.email,
  }) satisfies EmailMessage;
