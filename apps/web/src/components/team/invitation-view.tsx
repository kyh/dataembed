"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";

import { invitationPath, workspacePath } from "@repo/contract/workspace/workspace-paths";
import type { InvitationDetails } from "@repo/contract/workspace/workspace-schema";
import { roleInSentence } from "@repo/contract/workspace/workspace-schema";
import { authClient } from "@/auth/auth-client";
import { authPageHref } from "@/auth/next-path";
import { orpc } from "@/orpc/client";

import { invitationState } from "./invitation-state";
import { HomeButton, InvitationPanel } from "./invitation-panel";

/** Open, and sent to the viewer: join (then open the workspace), or turn it down. */
const AcceptInvitation = ({ invitation }: { invitation: InvitationDetails }) => {
  const router = useRouter();
  const accept = useMutation(
    orpc.workspace.acceptInvitation.mutationOptions({
      onSuccess: ({ workspace }) => {
        router.push(workspacePath(workspace.slug));
      },
    }),
  );
  // Its `invalidates` reads the invitation again, which then shows it declined.
  const decline = useMutation(orpc.workspace.declineInvitation.mutationOptions());
  // Stays busy after accepting: the workspace is opening.
  const joining = accept.isPending || accept.isSuccess;
  // With the address when the server shares it (the inviter verified it): a name is easy to borrow.
  const inviter =
    invitation.inviterEmail === null
      ? invitation.inviterName
      : `${invitation.inviterName} (${invitation.inviterEmail})`;
  return (
    <InvitationPanel
      title={`Join ${invitation.workspaceName}`}
      actions={
        <>
          <Button
            loading={joining}
            disabled={decline.isPending}
            onClick={() => accept.mutate({ id: invitation.id })}
          >
            Accept and join
          </Button>
          <Button
            variant="ghost"
            loading={decline.isPending}
            disabled={joining}
            onClick={() => decline.mutate({ id: invitation.id })}
          >
            Decline
          </Button>
        </>
      }
    >
      <p className="[overflow-wrap:anywhere]">
        {inviter} invited you to join as {roleInSentence(invitation.role)}.
      </p>
    </InvitationPanel>
  );
};

/**
 * Open, but sent to another address than the one signed in: sign out, then in again as the invited
 * address, and come back to the invitation.
 */
const WrongAccount = ({ email, invitation }: { email: string; invitation: InvitationDetails }) => {
  const switchAccount = useMutation({
    mutationFn: async () => {
      await authClient.signOut();
    },
    onSettled: () => {
      window.location.assign(authPageHref("/auth/login", invitationPath(invitation.id)));
    },
  });
  return (
    <InvitationPanel
      title="This invitation is for someone else"
      actions={
        <>
          <Button
            loading={switchAccount.isPending || switchAccount.isSuccess}
            onClick={() => switchAccount.mutate()}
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
    </InvitationPanel>
  );
};

/** The viewer is in the workspace, from before or from accepting just now: a link to it. */
const AlreadyMember = ({ invitation }: { invitation: InvitationDetails }) => {
  const { workspaceSlug } = invitation;
  return (
    <InvitationPanel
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

const ClosedInvitation = ({ message, title }: { message: string; title: string }) => (
  <InvitationPanel title={title} actions={<HomeButton />}>
    <p>{message}</p>
  </InvitationPanel>
);

/**
 * An invitation as its link shows it to someone signed in: join it, switch accounts, open a
 * workspace they're already in, or why it can't be used any more. Read from the cache the page
 * hydrates, which accepting or declining reads again, so every answer lands on the screen a reload
 * shows.
 */
export const InvitationView = ({
  email,
  id,
}: {
  /** The signed-in person's address. */
  email: string;
  id: string;
}) => {
  const { data: invitation } = useSuspenseQuery(
    orpc.workspace.invitation.queryOptions({ input: { id } }),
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
    case "expired": {
      return (
        <ClosedInvitation
          title="This invitation expired"
          message={`Ask ${invitation.inviterName} for a new one.`}
        />
      );
    }
    case "accepted": {
      return (
        <ClosedInvitation
          title="This invitation was already accepted"
          message={`Ask ${invitation.inviterName} if you need another invitation to ${invitation.workspaceName}.`}
        />
      );
    }
    case "revoked": {
      return (
        <ClosedInvitation
          title="This invitation was revoked"
          message={`Ask ${invitation.inviterName} if you still need access to ${invitation.workspaceName}.`}
        />
      );
    }
    case "declined": {
      return (
        <ClosedInvitation
          title="This invitation was declined"
          message={`Ask ${invitation.inviterName} for a new one if you'd like to join ${invitation.workspaceName}.`}
        />
      );
    }
    default: {
      return state satisfies never;
    }
  }
};
