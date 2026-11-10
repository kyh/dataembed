"use client";

import { useRouter } from "next/navigation";
import { workspacePath } from "@repo/contract/workspace/workspace-paths";
import { invitationPath } from "@repo/contract/workspace/workspace-schema";
import { useMutation } from "@tanstack/react-query";

import { authClient } from "@/auth/auth-client";
import { authPageHref } from "@/auth/next-path";
import { orpc } from "@/orpc/client";

/* What the invitation page does. */

/** Joins the workspace, then opens it. */
export const useAcceptInvitation = () => {
  const router = useRouter();
  return useMutation(
    orpc.workspace.acceptInvitation.mutationOptions({
      onSuccess: ({ workspace }) => {
        router.push(workspacePath(workspace.slug));
      },
    }),
  );
};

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
      window.location.assign(authPageHref("/auth/login", invitationPath(invitationId)));
    },
  });
