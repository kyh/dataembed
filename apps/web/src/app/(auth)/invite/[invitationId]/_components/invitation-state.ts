import type {
  InvitationDetail,
  InvitationStatus,
} from "@repo/contract/invitation/invitation-schema";

type InvitationState =
  | "accept"
  | "wrong-account"
  | "already-member"
  | Exclude<InvitationStatus, "open">;

export const invitationState = ({
  alreadyMember,
  forYou,
  status,
}: Pick<InvitationDetail, "alreadyMember" | "forYou" | "status">) => {
  if (alreadyMember) {
    return "already-member" satisfies InvitationState;
  }

  if (status === "open") {
    return (forYou ? "accept" : "wrong-account") satisfies InvitationState;
  }

  return status;
};
