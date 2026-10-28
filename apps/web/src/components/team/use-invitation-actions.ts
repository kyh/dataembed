"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { authClient } from "@/auth/auth-client";
import { loginPathFor } from "@/auth/protected-routes";
import { client, orpc } from "@/orpc/react";

import { changingWorkspace } from "./changing-workspace";
import { invitationPath } from "./invitation-panel";

/*
 * What the invitation page does. Joining ends in a full page load of /home: whatever this tab
 * had cached belongs to the workspace it showed before.
 */

/** Joins the workspace (the session moves to it), and opens it. */
export const useAcceptInvitation = (invitationId: string) =>
  useMutation({
    mutationFn: () =>
      changingWorkspace((moving) =>
        client.workspace.acceptInvitation({ id: invitationId }, moving),
      ),
    onSuccess: () => {
      window.location.assign("/home");
    },
  });

/** Turns the invitation down; its link stops working. */
export const useDeclineInvitation = () => {
  const queryClient = useQueryClient();
  return useMutation(
    orpc.workspace.declineInvitation.mutationOptions({
      onSuccess: () => queryClient.invalidateQueries({ queryKey: orpc.workspace.invitation.key() }),
    }),
  );
};

/** Signs out, then signs in again (as the invited address) and comes back to the invitation. */
export const useSignInAsInvitee = (invitationId: string) =>
  useMutation({
    mutationFn: async () => {
      await authClient.signOut();
    },
    onSettled: () => {
      window.location.assign(loginPathFor(invitationPath(invitationId)));
    },
  });
