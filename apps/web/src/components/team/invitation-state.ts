import type { InvitationDetails } from "@repo/contract/workspace/workspace-schema";

/**
 * What an invitation link's page shows a signed-in person:
 * - `accept`: theirs and still open; they can accept or decline it;
 * - `wrong-account`: still open, but sent to another address than the one they're signed in with;
 * - `already-member`: they're in the workspace already (whatever became of the invitation);
 * - `expired`, `accepted`, `revoked`, `declined`: closed; nothing to do but ask for a new one.
 */
export type InvitationState =
  | "accept"
  | "wrong-account"
  | "already-member"
  | "expired"
  | "accepted"
  | "revoked"
  | "declined";

export const invitationState = (
  invitation: Pick<InvitationDetails, "alreadyMember" | "forYou" | "status">,
): InvitationState => {
  // First: accepting again would add them twice, and an accepted one is how they got in.
  if (invitation.alreadyMember) {
    return "already-member";
  }
  switch (invitation.status) {
    case "pending": {
      return invitation.forYou ? "accept" : "wrong-account";
    }
    case "expired":
    case "accepted": {
      return invitation.status;
    }
    case "canceled": {
      return "revoked";
    }
    case "rejected": {
      return "declined";
    }
    default: {
      return invitation.status satisfies never;
    }
  }
};
