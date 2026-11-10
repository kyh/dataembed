import type {
  InvitationDetails,
  InvitationStatus,
} from "@repo/contract/workspace/workspace-schema";

/**
 * What an invitation link's page shows a signed-in person:
 * - `accept`: theirs and still open; they can accept or decline it;
 * - `wrong-account`: still open, but sent to another address than the one they're signed in with;
 * - `already-member`: they're in the workspace already (whatever became of the invitation);
 * - `expired`, `accepted`, `revoked`, `declined`: closed; nothing to do but ask for a new one.
 */
type InvitationState =
  | "accept"
  | "wrong-account"
  | "already-member"
  | Exclude<InvitationStatus, "open">;

// Already a member first: accepting again would add them twice, and an accepted one is how they got
// in.
export const invitationState = ({
  alreadyMember,
  forYou,
  status,
}: Pick<InvitationDetails, "alreadyMember" | "forYou" | "status">): InvitationState => {
  if (alreadyMember) {
    return "already-member";
  }
  if (status === "open") {
    return forYou ? "accept" : "wrong-account";
  }
  return status;
};
