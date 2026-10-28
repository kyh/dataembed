"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import { client, orpc } from "@/orpc/react";

import { changingWorkspace } from "./changing-workspace";
import { refreshAfterRefusal } from "./team-refusals";
import { focusHeadingIfDropped } from "./use-focus-heading-when-controls-go";
import type { HeadingRef } from "./use-focus-heading-when-controls-go";

/*
 * Team changes go through the `workspace.*` procedures, which decide who may do what. They act in
 * the workspace this tab shows (its calls name it: a tab another tab moved on is refused as out of
 * date), and name members and invitations by email. Each mutation invalidates only the reads it
 * changes.
 */

const openHome = () => {
  window.location.assign("/home");
};

/**
 * Re-reads the team. The members and the viewer's role first: the pending invitations are an
 * admin-only read, which the page stops showing once the viewer is no longer an admin.
 */
const refreshTeam = async (queryClient: QueryClient) => {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: orpc.workspace.members.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.workspace.get.key() }),
  ]);
  await queryClient.invalidateQueries({ queryKey: orpc.workspace.invitations.key() });
};

/**
 * Every team change's `onError`: a refusal of the viewer's standing re-reads the team. Given the
 * page's heading, focus the re-read drops (the control that had it went) moves there.
 */
const refreshTeamAfterRefusal = (queryClient: QueryClient, headingRef?: HeadingRef) =>
  refreshAfterRefusal(async () => {
    await refreshTeam(queryClient);
    if (headingRef !== undefined) {
      await focusHeadingIfDropped(headingRef);
    }
  });

/**
 * Invites an address, or sends its pending invitation again for another full term (an expired one
 * gets a new link). The answer's invitation id makes its link.
 */
export const useInviteMember = () => {
  const queryClient = useQueryClient();
  return useMutation(
    orpc.workspace.invite.mutationOptions({
      onError: refreshTeamAfterRefusal(queryClient),
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: orpc.workspace.invitations.key() }),
    }),
  );
};

/** Revokes the invitation to an address: its link stops working. */
export const useRevokeInvitation = () => {
  const queryClient = useQueryClient();
  return useMutation(
    orpc.workspace.revokeInvitation.mutationOptions({
      onError: refreshTeamAfterRefusal(queryClient),
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: orpc.workspace.invitations.key() }),
    }),
  );
};

/**
 * Gives a member another role. `headingRef`: the members heading, where focus goes if a refusal
 * takes the picker away.
 */
export const useUpdateMemberRole = (headingRef: HeadingRef) => {
  const queryClient = useQueryClient();
  return useMutation(
    orpc.workspace.updateMemberRole.mutationOptions({
      onError: refreshTeamAfterRefusal(queryClient, headingRef),
      onSuccess: () => queryClient.invalidateQueries({ queryKey: orpc.workspace.members.key() }),
    }),
  );
};

/**
 * Removes a member from the workspace (their API keys stop working, and invitations to them are
 * revoked). `headingRef`: the members heading, where focus goes if a refusal takes the Remove
 * button away.
 */
export const useRemoveMember = (headingRef: HeadingRef) => {
  const queryClient = useQueryClient();
  return useMutation(
    orpc.workspace.removeMember.mutationOptions({
      onError: refreshTeamAfterRefusal(queryClient, headingRef),
      onSuccess: () =>
        Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.workspace.members.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.workspace.invitations.key() }),
        ]),
    }),
  );
};

/**
 * Leaves the workspace, then loads home afresh: the server opens another workspace of theirs (or
 * a new personal one), and nothing cached for this one may be shown again.
 */
export const useLeaveWorkspace = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => changingWorkspace((moving) => client.workspace.leave({}, moving)),
    onError: refreshTeamAfterRefusal(queryClient),
    onSuccess: openHome,
  });
};
