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

import { authResult } from "./auth-result";
import { supersededInvitations } from "./superseded-invitations";

/*
 * Team changes go through better-auth's organization endpoints, which enforce who may do what.
 * Every call names the workspace the page shows (`organizationId`) rather than leaving it to the
 * session's active one, which another tab may have switched in the meantime. Each mutation
 * invalidates only the reads it changes.
 */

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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: orpc.workspace.invitations.key() }),
  });
};

/** Gives a member another role. Changing the viewer's own role also changes `workspace.get`. */
export const useUpdateMemberRole = (organizationId: string) => {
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

/** Removes a member from the workspace (their API keys stop working too). */
export const useRemoveMember = (organizationId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (member: WorkspaceMember) =>
      authResult(
        await authClient.organization.removeMember({
          memberIdOrEmail: member.id,
          organizationId,
        }),
        "Couldn't remove them.",
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: orpc.workspace.members.key() }),
  });
};

/**
 * Leaves the workspace, then loads home afresh: the server opens another workspace of theirs (or
 * a new personal one), and nothing cached for this one may be shown again.
 */
export const useLeaveWorkspace = (organizationId: string) =>
  useMutation({
    mutationFn: async () =>
      authResult(
        await authClient.organization.leave({ organizationId }),
        "Couldn't leave the workspace.",
      ),
    onSuccess: () => {
      window.location.assign("/home");
    },
  });
