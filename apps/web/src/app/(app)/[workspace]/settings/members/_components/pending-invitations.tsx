"use client";

import type { EmailDelivery } from "@repo/contract/email-delivery";
import type { PendingInvitation } from "@repo/contract/invitation/invitation-schema";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { toast } from "@repo/ui/lib/toast";
import { useMutation, useQuery } from "@tanstack/react-query";
import { MailIcon } from "lucide-react";

import { CopyButton } from "#/components/app/code-snippet.tsx";
import { LocalDate } from "#/components/app/local-date.tsx";
import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { EmptyNote, SettingsTable } from "#/components/settings/settings-table.tsx";
import { INVITATION_EMAIL_NOTES, ROLE_LABELS } from "#/components/workspace/role-labels.ts";
import { orpc } from "#/orpc/client.ts";

const toastResent = ({ email, status }: PendingInvitation, emailDelivery: EmailDelivery) => {
  const renewed = status === "open";

  if (emailDelivery === "sent") {
    toast.success(
      renewed ? `Invitation to ${email} sent again` : `New invitation sent to ${email}`,
      {
        description: renewed
          ? "Its link works for another 7 days."
          : "The new link works for 7 days.",
      },
    );

    return;
  }

  toast.warning(
    renewed ? `Invitation to ${email} renewed for 7 days` : `New invitation to ${email} made`,
    { description: INVITATION_EMAIL_NOTES[emailDelivery] },
  );
};

const InvitationRow = ({ invitation }: { invitation: PendingInvitation }) => {
  const workspace = useWorkspaceSlug();
  const resend = useMutation(orpc.invitations.create.mutationOptions());
  const revoke = useMutation(orpc.invitations.revoke.mutationOptions());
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
              value={invitation.url}
            />
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy}
            loading={resend.isPending}
            onClick={() => {
              resend.mutate(
                { email: invitation.email, role: invitation.role, workspace },
                {
                  onSuccess: ({ emailDelivery }) => {
                    toastResent(invitation, emailDelivery);
                  },
                },
              );
            }}
          >
            Resend<span className="sr-only"> the invitation to {invitation.email}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy}
            loading={revoke.isPending}
            onClick={() => {
              revoke.mutate(
                { email: invitation.email, workspace },
                {
                  onSuccess: () => {
                    toast.success(`Invitation to ${invitation.email} revoked`);
                  },
                },
              );
            }}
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

const InvitationsBody = ({ invitations }: { invitations: PendingInvitation[] }) => {
  if (invitations.length === 0) {
    return <EmptyNote icon={MailIcon}>No invitations waiting for an answer.</EmptyNote>;
  }

  return (
    <SettingsTable columns={INVITATION_COLUMNS}>
      {invitations.map((invitation) => (
        <InvitationRow key={invitation.id} invitation={invitation} />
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
export const PendingInvitations = () => {
  const workspace = useWorkspaceSlug();

  const invitations = readStateOf(
    useQuery(orpc.invitations.list.queryOptions({ input: { workspace } })),
  );

  return (
    <section aria-labelledby="pending-invitations" className="flex flex-col gap-3">
      <h3
        id="pending-invitations"
        className="text-(length:--ui-text) font-medium text-muted-foreground"
      >
        Pending invitations
      </h3>
      {invitations.kind === "ready" ? (
        <InvitationsBody invitations={invitations.data.invitations} />
      ) : (
        <ReadFallback read={invitations} loading={<Skeleton className="h-20" />} />
      )}
    </section>
  );
};
