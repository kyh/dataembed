"use client";

import { useMutation } from "@tanstack/react-query";

import { authClient } from "@/auth/auth-client";
import { loginPathFor } from "@/auth/protected-routes";

import { authResult } from "./auth-result";
import { changingWorkspace } from "./changing-workspace";
import { invitationPath } from "./invitation-panel";

/*
 * What the invitation page does. Joining ends in a full page load of /home: whatever this tab
 * had cached belongs to the workspace it showed before.
 */

/** Joins the workspace, makes it the active one, and opens it. */
export const useAcceptInvitation = (invitationId: string) =>
  useMutation({
    mutationFn: () =>
      changingWorkspace(async () => {
        const accepted = authResult(
          await authClient.organization.acceptInvitation({ invitationId }),
          "Couldn't accept the invitation.",
        );
        const organizationId = accepted?.invitation.organizationId;
        if (organizationId) {
          // better-auth already made it the active workspace when accepting; this only makes sure.
          await authClient.organization.setActive({ organizationId });
        }
      }),
    onSuccess: () => {
      window.location.assign("/home");
    },
  });

/** Turns the invitation down; its link stops working. */
export const useDeclineInvitation = (invitationId: string) =>
  useMutation({
    mutationFn: async () => {
      authResult(
        await authClient.organization.rejectInvitation({ invitationId }),
        "Couldn't decline the invitation.",
      );
    },
  });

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
