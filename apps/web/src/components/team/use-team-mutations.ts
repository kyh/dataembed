"use client";

import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";

import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { isRefusal } from "@/lib/show-error";
import { orpc } from "@/orpc/client";

import { focusHeadingIfDropped } from "./use-focus-heading-when-controls-go";
import type { HeadingRef } from "./use-focus-heading-when-controls-go";

/**
 * Runs once the team was read again: a refusal because the viewer was demoted or removed takes the
 * focused control away, so focus moves to the heading.
 */
export const settleTeamChange = (headingRef: HeadingRef) => (error: Error | null) => {
  if (error !== null && isRefusal(error)) {
    void focusHeadingIfDropped(headingRef);
  }
};

/** Also resends a pending invitation for another full term (an expired one gets a new link). */
export const useInviteMember = () =>
  useMutation(orpc.workspace.invite.mutationOptions({ meta: { errorToast: false } }));

export const useResendInvitation = () => useMutation(orpc.workspace.invite.mutationOptions());

export const useRevokeInvitation = () =>
  useMutation(orpc.workspace.revokeInvitation.mutationOptions());

/** `headingRef` takes focus if a refusal takes the picker away. */
export const useUpdateMemberRole = (headingRef: HeadingRef) => {
  const settle = settleTeamChange(headingRef);
  return useMutation(
    orpc.workspace.updateMemberRole.mutationOptions({
      onSettled: (_answer, error) => settle(error),
    }),
  );
};

/** `headingRef` takes focus if a refusal takes the Remove button away. */
export const useRemoveMember = (headingRef: HeadingRef) => {
  const settle = settleTeamChange(headingRef);
  return useMutation(
    orpc.workspace.removeMember.mutationOptions({
      onSettled: (_answer, error) => settle(error),
    }),
  );
};

/** Then opens the app's entry: another workspace, or the page that makes one. */
export const useLeaveWorkspace = () => {
  const router = useRouter();
  return useMutation(
    orpc.workspace.leave.mutationOptions({
      onSuccess: () => {
        router.replace(APP_ENTRY_PATH);
      },
    }),
  );
};
