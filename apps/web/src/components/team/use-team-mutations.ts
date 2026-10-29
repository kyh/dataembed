"use client";

import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";

import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { orpc } from "@/orpc/client";
import { isRefusal } from "@/orpc/mutation-effects";

import { focusHeadingIfDropped } from "./use-focus-heading-when-controls-go";
import type { HeadingRef } from "./use-focus-heading-when-controls-go";

/*
 * Team changes go through the `workspace.*` procedures, which decide who may do what. They act in
 * the workspace the page shows (its URL names it), and name members and invitations by email.
 * Their effects (`mutation-effects.ts`) refresh the reads each one changes, and the whole team
 * after a refusal of the viewer's standing (they were demoted or removed meanwhile), so the page
 * stops offering what they can't do.
 */

/**
 * A team change's `onSettled`: after a refusal's re-read settled, focus the page dropped (the
 * control that had it went) moves to the page's heading.
 */
export const refocusAfterRefusal = (headingRef: HeadingRef) => (error: Error | null) => {
  if (error !== null && isRefusal(error)) {
    void focusHeadingIfDropped(headingRef);
  }
};

/**
 * Invites an address, or sends its pending invitation again for another full term (an expired one
 * gets a new link). The answer's invitation id makes its link. The invite form shows a failure
 * next to its button.
 */
export const useInviteMember = () =>
  useMutation(orpc.workspace.invite.mutationOptions({ meta: { errorToast: false } }));

/** Sends a pending invitation again, from its row: a failure is a toast. */
export const useResendInvitation = () => useMutation(orpc.workspace.invite.mutationOptions());

/** Revokes the invitation to an address: its link stops working. */
export const useRevokeInvitation = () =>
  useMutation(orpc.workspace.revokeInvitation.mutationOptions());

/**
 * Gives a member another role. `headingRef`: the members heading, where focus goes if a refusal
 * takes the picker away.
 */
export const useUpdateMemberRole = (headingRef: HeadingRef) => {
  const refocus = refocusAfterRefusal(headingRef);
  return useMutation(
    orpc.workspace.updateMemberRole.mutationOptions({
      onSettled: (_answer, error) => refocus(error),
    }),
  );
};

/**
 * Removes a member from the workspace (their API keys stop working, and invitations to them are
 * revoked). `headingRef`: the members heading, where focus goes if a refusal takes the Remove
 * button away.
 */
export const useRemoveMember = (headingRef: HeadingRef) => {
  const refocus = refocusAfterRefusal(headingRef);
  return useMutation(
    orpc.workspace.removeMember.mutationOptions({
      onSettled: (_answer, error) => refocus(error),
    }),
  );
};

/**
 * Leaves the workspace, then opens the app's entry: another workspace of theirs, or the page that
 * makes one when this was their last.
 */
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
