"use client";

import type {
  InvitationDetail,
  InvitationStatus,
} from "@repo/contract/invitation/invitation-schema";
import { roleInSentence } from "@repo/contract/member/member-schema";
import { invitationPath, workspacePath } from "@repo/contract/workspace/workspace-paths";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { authClient } from "#/auth/auth-client.ts";
import { authPageHref } from "#/auth/next-path.ts";
import { useLeaving } from "#/hooks/use-leaving.ts";
import { orpc } from "#/orpc/client.ts";

import { HomeButton, InvitationCard } from "./invitation-card.tsx";
import { invitationState } from "./invitation-state.ts";

const AcceptInvitation = ({ invitation }: { invitation: InvitationDetail }) => {
  const router = useRouter();

  const accept = useMutation(
    orpc.invitations.accept.mutationOptions({
      onSuccess: ({ workspace }) => {
        router.push(workspacePath(workspace.slug));
      },
    }),
  );

  const decline = useMutation(orpc.invitations.decline.mutationOptions());
  const joining = useLeaving(accept);

  const inviter =
    invitation.inviterEmail === null
      ? invitation.inviterName
      : `${invitation.inviterName} (${invitation.inviterEmail})`;

  return (
    <InvitationCard
      title={`Join ${invitation.workspaceName}`}
      actions={
        <>
          <Button
            loading={joining}
            disabled={decline.isPending}
            onClick={() => {
              accept.mutate({ invitationId: invitation.id });
            }}
          >
            Accept and join
          </Button>
          <Button
            variant="ghost"
            loading={decline.isPending}
            disabled={joining}
            onClick={() => {
              decline.mutate({ invitationId: invitation.id });
            }}
          >
            Decline
          </Button>
        </>
      }
    >
      <p className="[overflow-wrap:anywhere]">
        {inviter} invited you to join as {roleInSentence(invitation.role)}.
      </p>
    </InvitationCard>
  );
};

const WrongAccount = ({ email, invitation }: { email: string; invitation: InvitationDetail }) => {
  const switchAccount = useMutation({
    mutationFn: async () => await authClient.signOut({ fetchOptions: { throw: true } }),
    onSuccess: () => {
      window.location.assign(authPageHref("/auth/login", invitationPath(invitation.id)));
    },
  });

  const switching = useLeaving(switchAccount);

  return (
    <InvitationCard
      title="This invitation is for someone else"
      actions={
        <>
          <Button
            loading={switching}
            onClick={() => {
              switchAccount.mutate();
            }}
          >
            Sign in with another account
          </Button>
          <HomeButton />
        </>
      }
    >
      <p>
        This invitation was sent to {invitation.invitedEmailHint}. You&apos;re signed in as{" "}
        <span className="font-medium text-foreground">{email}</span>.
      </p>
    </InvitationCard>
  );
};

const AlreadyMember = ({ invitation }: { invitation: InvitationDetail }) => {
  const { workspaceSlug } = invitation;

  return (
    <InvitationCard
      title={`You're in ${invitation.workspaceName}`}
      actions={
        workspaceSlug === null ? (
          <HomeButton />
        ) : (
          <Link href={workspacePath(workspaceSlug)} className={buttonVariants()}>
            Open {invitation.workspaceName}
          </Link>
        )
      }
    />
  );
};

const CLOSED_TITLES = {
  accepted: "This invitation was already accepted",
  declined: "This invitation was declined",
  expired: "This invitation expired",
  revoked: "This invitation was revoked",
} satisfies Record<Exclude<InvitationStatus, "open">, string>;

const ClosedInvitation = ({
  invitation,
  status,
}: {
  invitation: InvitationDetail;
  status: keyof typeof CLOSED_TITLES;
}) => (
  <InvitationCard title={CLOSED_TITLES[status]} actions={<HomeButton />}>
    <p>
      Ask {invitation.inviterName} for a new invitation to {invitation.workspaceName}.
    </p>
  </InvitationCard>
);

/**
 * An invitation as its link shows it to someone signed in: join it, switch accounts, open a
 * workspace they're already in, or why it can't be used any more. Read from the cache the page
 * hydrates, which accepting or declining reads again, so every answer lands on the screen a reload
 * shows.
 */
export const InvitationPage = ({
  email,
  invitationId,
}: {
  /** The signed-in person's address. */
  email: string;
  invitationId: string;
}) => {
  const { data: invitation } = useSuspenseQuery(
    orpc.invitations.get.queryOptions({ input: { invitationId } }),
  );

  const state = invitationState(invitation);

  switch (state) {
    case "accept": {
      return <AcceptInvitation invitation={invitation} />;
    }

    case "wrong-account": {
      return <WrongAccount email={email} invitation={invitation} />;
    }

    case "already-member": {
      return <AlreadyMember invitation={invitation} />;
    }

    case "expired":
    case "accepted":
    case "revoked":
    case "declined": {
      return <ClosedInvitation invitation={invitation} status={state} />;
    }

    default: {
      return state satisfies never;
    }
  }
};
