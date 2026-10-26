import type { PendingInvitation } from "@repo/contract/workspace/workspace-schema";

/**
 * True when the invitation has expired by `now`: the list's `expired` flag was decided when it was
 * read, and an invitation can run out while the page is open.
 */
const hasExpired = (invitation: PendingInvitation, now: number): boolean =>
  invitation.expired || Date.parse(invitation.expiresAt) <= now;

/**
 * The expired invitations a new invitation to `email` replaces. better-auth ignores an expired
 * invitation when someone is invited again and leaves it pending beside the new one; revoking it
 * keeps the list at one invitation per address. Expiry is decided at call time (`now`).
 */
export const supersededInvitations = (
  invitations: readonly PendingInvitation[],
  email: string,
  newInvitationId: string,
  now: number = Date.now(),
): PendingInvitation[] => {
  const address = email.trim().toLowerCase();
  return invitations.filter(
    (invitation) =>
      hasExpired(invitation, now) &&
      invitation.id !== newInvitationId &&
      invitation.email.toLowerCase() === address,
  );
};
