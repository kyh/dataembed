import type { PendingInvitation } from "@repo/contract/workspace/workspace-schema";

/**
 * The expired invitations a new invitation to `email` replaces. better-auth ignores an expired
 * invitation when someone is invited again and leaves it pending beside the new one; revoking it
 * keeps the list at one invitation per address.
 */
export const supersededInvitations = (
  invitations: readonly PendingInvitation[],
  email: string,
  newInvitationId: string,
): PendingInvitation[] => {
  const address = email.trim().toLowerCase();
  return invitations.filter(
    (invitation) =>
      invitation.expired &&
      invitation.id !== newInvitationId &&
      invitation.email.toLowerCase() === address,
  );
};
