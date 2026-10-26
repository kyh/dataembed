"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import type {
  InvitedRole,
  MemberRole,
  PendingInvitation,
  WorkspaceMember,
} from "@repo/contract/workspace/workspace-schema";
import { authClient } from "@/auth/auth-client";
import { orpc } from "@/orpc/react";

import {
  authResult,
  isNotAMemberRefusal,
  refreshAfterRefusal,
  removalRefusal,
} from "./auth-result";
import { changingWorkspace } from "./changing-workspace";
import { supersededInvitations } from "./superseded-invitations";
import { focusHeadingIfDropped } from "./use-focus-heading-when-controls-go";
import type { HeadingRef } from "./use-focus-heading-when-controls-go";

/*
 * Team changes go through better-auth's organization endpoints, which enforce who may do what.
 * Every call names the workspace the page shows (`organizationId`) rather than leaving it to the
 * session's active one, which another tab may have switched in the meantime. Each mutation
 * invalidates only the reads it changes.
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
 * Revokes the expired invitations to `email` that a new or renewed invitation (`keepId`) replaces,
 * as the list shows them (`supersededInvitations`). Best effort: one that can't be revoked just
 * stays listed as expired.
 */
const revokeSuperseded = async (queryClient: QueryClient, email: string, keepId: string) => {
  const listed = queryClient.getQueryData(orpc.workspace.invitations.queryKey());
  await Promise.allSettled(
    supersededInvitations(listed?.invitations ?? [], email, keepId).map((expired) =>
      authClient.organization.cancelInvitation({ invitationId: expired.id }),
    ),
  );
};

/** Invites someone; the answer's `id` makes the invitation's link. */
export const useInviteMember = (organizationId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ email, role }: { email: string; role: InvitedRole }) => {
      const invitation = authResult(
        await authClient.organization.inviteMember({ email, organizationId, role }),
        "Couldn't create the invitation.",
      );
      if (!invitation) {
        throw new Error("Couldn't create the invitation.");
      }
      await revokeSuperseded(queryClient, email, invitation.id);
      return invitation;
    },
    onError: refreshTeamAfterRefusal(queryClient),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: orpc.workspace.invitations.key() }),
  });
};

/**
 * Sends an invitation again for another full term. better-auth renews an open invitation in
 * place, but answers an expired one with a new invitation; the expired one is then revoked.
 */
export const useResendInvitation = (organizationId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (invitation: PendingInvitation) => {
      const renewed = authResult(
        await authClient.organization.inviteMember({
          email: invitation.email,
          organizationId,
          resend: true,
          role: invitation.role,
        }),
        "Couldn't send the invitation again.",
      );
      if (renewed) {
        await revokeSuperseded(queryClient, invitation.email, renewed.id);
      }
      return renewed;
    },
    onError: refreshTeamAfterRefusal(queryClient),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: orpc.workspace.invitations.key() }),
  });
};

/** Revokes an invitation: its link stops working. */
export const useRevokeInvitation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (invitation: PendingInvitation) =>
      authResult(
        await authClient.organization.cancelInvitation({ invitationId: invitation.id }),
        "Couldn't revoke the invitation.",
      ),
    onError: refreshTeamAfterRefusal(queryClient),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: orpc.workspace.invitations.key() }),
  });
};

/**
 * Gives a member another role. Changing the viewer's own role also changes `workspace.get`.
 * `headingRef`: the members heading, where focus goes if a refusal takes the picker away.
 */
export const useUpdateMemberRole = (organizationId: string, headingRef: HeadingRef) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ member, role }: { member: WorkspaceMember; role: MemberRole }) =>
      authResult(
        await authClient.organization.updateMemberRole({
          memberId: member.id,
          organizationId,
          role,
        }),
        "Couldn't change the role.",
      ),
    onError: refreshTeamAfterRefusal(queryClient, headingRef),
    onSuccess: async (_data, { member }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: orpc.workspace.members.key() }),
        member.isYou
          ? queryClient.invalidateQueries({ queryKey: orpc.workspace.get.key() })
          : undefined,
      ]);
    },
  });
};

/**
 * Runs a call that takes the viewer out of the workspace (leaving, removing themselves), after
 * which home opens (`changingWorkspace`). Someone removed while the page was open is out already,
 * which is all the call was for: that refusal counts as done, so home opens as after leaving
 * instead of showing an error.
 */
const leaving = <TResult>(call: () => Promise<TResult>): Promise<void> =>
  changingWorkspace(async () => {
    try {
      await call();
    } catch (error) {
      if (!(error instanceof Error && isNotAMemberRefusal(error))) {
        throw error;
      }
    }
  });

/**
 * Removes a member from the workspace (their API keys stop working too). `headingRef`: the
 * members heading, where focus goes if a refusal takes the Remove button away.
 */
export const useRemoveMember = (organizationId: string, headingRef: HeadingRef) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (member: WorkspaceMember) => {
      const remove = async () =>
        authResult(
          await authClient.organization.removeMember({
            memberIdOrEmail: member.id,
            organizationId,
          }),
          "Couldn't remove them.",
        );
      if (member.isYou) {
        await leaving(remove);
        return;
      }
      try {
        await remove();
      } catch (error) {
        throw error instanceof Error ? removalRefusal(error) : error;
      }
    },
    onError: refreshTeamAfterRefusal(queryClient, headingRef),
    onSuccess: (_data, member) =>
      member.isYou
        ? openHome()
        : queryClient.invalidateQueries({ queryKey: orpc.workspace.members.key() }),
  });
};

/**
 * Leaves the workspace, then loads home afresh: the server opens another workspace of theirs (or
 * a new personal one), and nothing cached for this one may be shown again.
 */
export const useLeaveWorkspace = (organizationId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      leaving(async () =>
        authResult(
          await authClient.organization.leave({ organizationId }),
          "Couldn't leave the workspace.",
        ),
      ),
    onError: refreshTeamAfterRefusal(queryClient),
    onSuccess: openHome,
  });
};
