"use client";

import { invitationPath } from "@repo/contract/workspace/workspace-schema";
import { useMutation } from "@tanstack/react-query";

import { authClient } from "@/auth/auth-client";
import { loginPathFor } from "@/auth/protected-routes";
import { client, orpc } from "@/orpc/react";

import { changingWorkspace } from "./changing-workspace";

/*
 * What the invitation page does. Joining ends in a full page load of /home (`changingWorkspace`):
 * whatever this tab had cached belongs to the workspace it showed before.
 */

/** Joins the workspace (the session moves to it), and opens it. */
export const useAcceptInvitation = (invitationId: string) =>
  useMutation({
    mutationFn: () =>
      changingWorkspace((moving) =>
        client.workspace.acceptInvitation({ id: invitationId }, moving),
      ),
  });

/**
 * Turns the invitation down; its link stops working. Nothing cached reads it: the page got it
 * from the server, and shows the declined state itself.
 */
export const useDeclineInvitation = () =>
  useMutation(orpc.workspace.declineInvitation.mutationOptions());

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
