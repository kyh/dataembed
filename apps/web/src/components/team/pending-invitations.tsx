"use client";

import { useQuery } from "@tanstack/react-query";
import { MailIcon } from "lucide-react";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { toast } from "@repo/ui/components/sonner";

import { invitationLink } from "@repo/contract/workspace/workspace-paths";
import type { PendingInvitation } from "@repo/contract/workspace/workspace-schema";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { CopyButton } from "@/components/app/code-snippet";
import { ReadFallback } from "@/components/app/read-fallback";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { EmptyNote, SettingsTable } from "@/components/settings/settings-table";
import { orpc } from "@/orpc/client";

import { LocalDate } from "./local-date";
import { ROLE_LABELS } from "./team-labels";
import { useResendInvitation, useRevokeInvitation } from "./use-team-mutations";

const InvitationRow = ({
  invitation,
  origin,
}: {
  invitation: PendingInvitation;
  origin: string;
}) => {
  const workspace = useWorkspaceSlug();
  // Inviting the address again sends its invitation again, for another full term.
  const resend = useResendInvitation();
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
        {invitation.status === "open" ? (
          <LocalDate value={invitation.expiresAt} />
        ) : (
          <Badge variant="secondary">Expired</Badge>
        )}
      </td>
      <td className="py-3 text-right align-middle">
        <div className="flex items-center justify-end gap-1">
          {invitation.status === "open" ? (
            <CopyButton
              label={`Copy the invitation link for ${invitation.email}`}
              value={invitationLink(origin, invitation.id)}
            />
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy}
            loading={resend.isPending}
            onClick={() =>
              resend.mutate(
                { email: invitation.email, role: invitation.role, workspace },
                {
                  onSuccess: () =>
                    invitation.status === "open"
                      ? toast.success(`Invitation to ${invitation.email} sent again`, {
                          description: "Its link works for another 7 days.",
                        })
                      : toast.success(`New invitation sent to ${invitation.email}`, {
                          description: "The new link works for 7 days.",
                        }),
                },
              )
            }
          >
            Resend<span className="sr-only"> the invitation to {invitation.email}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy}
            loading={revoke.isPending}
            onClick={() =>
              revoke.mutate(
                { email: invitation.email, workspace },
                {
                  onSuccess: () => toast.success(`Invitation to ${invitation.email} revoked`),
                },
              )
            }
          >
            Revoke<span className="sr-only"> the invitation to {invitation.email}</span>
          </Button>
        </div>
      </td>
    </tr>
  );
};

const INVITATION_COLUMNS = [
  { label: "Email" },
  { label: "Role" },
  { label: "Invited by" },
  { label: "Expires" },
  { label: "Actions", srOnly: true },
];

const InvitationsBody = ({
  invitations,
  origin,
}: {
  invitations: PendingInvitation[];
  origin: string;
}) => {
  if (invitations.length === 0) {
    return <EmptyNote icon={MailIcon}>No invitations waiting for an answer.</EmptyNote>;
  }
  return (
    <SettingsTable columns={INVITATION_COLUMNS}>
      {invitations.map((invitation) => (
        <InvitationRow key={invitation.id} invitation={invitation} origin={origin} />
      ))}
    </SettingsTable>
  );
};

/**
 * Invitations to the workspace still waiting for an answer, for owners and admins. The page
 * prefetches them for those roles; for anyone promoted while the page is open they load here. A
 * refetch that fails keeps the invitations loaded before it (a refused team change re-reads the
 * team and these together, its `invalidates`), except FORBIDDEN: an admin demoted meanwhile may
 * see why for a moment, as the page stops showing the section.
 */
export const PendingInvitations = ({ origin }: { origin: string }) => {
  const workspace = useWorkspaceSlug();
  const invitations = readStateOf(
    useQuery(orpc.workspace.invitations.queryOptions({ input: { workspace } })),
  );
  return (
    <section aria-labelledby="pending-invitations" className="flex flex-col gap-3">
      <h3 id="pending-invitations" className="font-medium">
        Pending invitations
      </h3>
      {invitations.kind === "ready" ? (
        <InvitationsBody invitations={invitations.data.invitations} origin={origin} />
      ) : (
        <ReadFallback read={invitations} loading={<Skeleton className="h-20" />} />
      )}
    </section>
  );
};
