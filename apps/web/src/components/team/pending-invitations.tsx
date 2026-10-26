"use client";

import { useQuery } from "@tanstack/react-query";
import { MailIcon } from "lucide-react";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { toast } from "@repo/ui/components/sonner";

import type { PendingInvitation } from "@repo/contract/workspace/workspace-schema";
import { CopyButton } from "@/app/(app)/settings/ai/_components/code-snippet";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/react";

import { LocalDate } from "./local-date";
import { invitationLink, ROLE_LABELS } from "./team-labels";
import { useResendInvitation, useRevokeInvitation } from "./use-team-mutations";

const InvitationRow = ({
  invitation,
  organizationId,
  origin,
}: {
  invitation: PendingInvitation;
  organizationId: string;
  origin: string;
}) => {
  const resend = useResendInvitation(organizationId);
  const revoke = useRevokeInvitation();
  const busy = resend.isPending || revoke.isPending;
  return (
    <tr className="border-b last:border-0">
      <td className="py-3 pr-3 align-middle">
        <span className="font-medium break-all">{invitation.email}</span>
      </td>
      <td className="py-3 pr-3 align-middle">{ROLE_LABELS[invitation.role]}</td>
      <td className="py-3 pr-3 align-middle">{invitation.inviterName}</td>
      <td className="py-3 pr-3 align-middle whitespace-nowrap">
        {invitation.expired ? (
          <Badge variant="secondary">Expired</Badge>
        ) : (
          <LocalDate value={invitation.expiresAt} />
        )}
      </td>
      <td className="py-3 text-right align-middle">
        <div className="flex items-center justify-end gap-1">
          {invitation.expired ? null : (
            <CopyButton
              label={`Copy the invitation link for ${invitation.email}`}
              value={invitationLink(origin, invitation.id)}
            />
          )}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy}
            loading={resend.isPending}
            onClick={() =>
              resend.mutate(invitation, {
                onError: (error) => showError(error),
                onSuccess: () =>
                  toast.success(`Invitation to ${invitation.email} sent again`, {
                    description: "Its link works for another 7 days.",
                  }),
              })
            }
          >
            Resend
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy}
            loading={revoke.isPending}
            onClick={() =>
              revoke.mutate(invitation, {
                onError: (error) => showError(error),
                onSuccess: () => toast.success(`Invitation to ${invitation.email} revoked`),
              })
            }
          >
            Revoke
          </Button>
        </div>
      </td>
    </tr>
  );
};

const InvitationsBody = ({
  invitations,
  organizationId,
  origin,
}: {
  invitations: PendingInvitation[];
  organizationId: string;
  origin: string;
}) => {
  if (invitations.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        <MailIcon className="size-5" aria-hidden="true" />
        No invitations waiting for an answer.
      </div>
    );
  }
  return (
    <div className="relative min-w-0 overflow-x-auto">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead className="border-b text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="pb-2 font-medium">
              Email
            </th>
            <th scope="col" className="pb-2 font-medium">
              Role
            </th>
            <th scope="col" className="pb-2 font-medium">
              Invited by
            </th>
            <th scope="col" className="pb-2 font-medium">
              Expires
            </th>
            <th scope="col" className="pb-2">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {invitations.map((invitation) => (
            <InvitationRow
              key={invitation.id}
              invitation={invitation}
              organizationId={organizationId}
              origin={origin}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
};

/**
 * Invitations to the workspace still waiting for an answer, for owners and admins. The page
 * prefetches them for those roles; for anyone promoted while the page is open they load here.
 */
export const PendingInvitations = ({
  organizationId,
  origin,
}: {
  organizationId: string;
  origin: string;
}) => {
  const invitations = useQuery(orpc.workspace.invitations.queryOptions());
  return (
    <section aria-labelledby="pending-invitations" className="flex flex-col gap-3">
      <h3 id="pending-invitations" className="font-medium">
        Pending invitations
      </h3>
      {invitations.isPending ? <Skeleton className="h-20" /> : null}
      {invitations.isError ? (
        <p className="text-sm text-muted-foreground">
          Couldn&apos;t load the invitations: {invitations.error.message}
        </p>
      ) : null}
      {invitations.isSuccess ? (
        <InvitationsBody
          invitations={invitations.data.invitations}
          organizationId={organizationId}
          origin={origin}
        />
      ) : null}
    </section>
  );
};
