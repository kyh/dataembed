"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@repo/ui/components/button";

import type { InvitationDetails } from "@repo/contract/workspace/workspace-schema";
import { showError } from "@/lib/show-error";

import { invitationState } from "./invitation-state";
import { InvitationPanel } from "./invitation-panel";
import { roleInSentence } from "./team-labels";
import {
  useAcceptInvitation,
  useDeclineInvitation,
  useSignInAsInvitee,
} from "./use-invitation-actions";
import { useSwitchWorkspace } from "./use-workspace-mutations";

/** Navigation, so a link styled as a button: assistive tech announces a link. */
const HomeButton = ({ label = "Go to your workspace" }: { label?: string }) => (
  <Link href="/home" className={buttonVariants({ variant: "outline" })}>
    {label}
  </Link>
);

/** Open, and sent to the viewer: join, or turn it down. */
const AcceptInvitation = ({
  invitation,
  onDeclined,
}: {
  invitation: InvitationDetails;
  onDeclined: () => void;
}) => {
  const accept = useAcceptInvitation(invitation.id);
  const decline = useDeclineInvitation();
  // Stays busy after accepting: the workspace is loading.
  const joining = accept.isPending || accept.isSuccess;
  return (
    <InvitationPanel
      title={`Join ${invitation.workspaceName}`}
      actions={
        <>
          <Button
            loading={joining}
            disabled={decline.isPending}
            onClick={() => accept.mutate(undefined, { onError: (error) => showError(error) })}
          >
            Accept and join
          </Button>
          <Button
            variant="ghost"
            loading={decline.isPending}
            disabled={joining}
            onClick={() =>
              decline.mutate(
                { id: invitation.id },
                { onError: (error) => showError(error), onSuccess: onDeclined },
              )
            }
          >
            Decline
          </Button>
        </>
      }
    >
      {/*
        The address too when the server shares it (an inviter who verified it), as the email
        shows it: a name alone is easy to borrow.
      */}
      <p className="[overflow-wrap:anywhere]">
        {invitation.inviterEmail === null
          ? invitation.inviterName
          : `${invitation.inviterName} (${invitation.inviterEmail})`}{" "}
        invited you to join as {roleInSentence(invitation.role)}.
      </p>
    </InvitationPanel>
  );
};

/** Open, but sent to another address than the one signed in. */
const WrongAccount = ({ email, invitation }: { email: string; invitation: InvitationDetails }) => {
  const switchAccount = useSignInAsInvitee(invitation.id);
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

/** The viewer is in the workspace already: offer to open it. */
const AlreadyMember = ({ invitation }: { invitation: InvitationDetails }) => {
  const open = useSwitchWorkspace();
  const { workspaceId } = invitation;
  return (
    <InvitationPanel
      title={`You're already in ${invitation.workspaceName}`}
      actions={
        workspaceId === null ? (
          <HomeButton />
        ) : (
          <Button
            loading={open.isPending || open.isSuccess}
            onClick={() => open.mutate(workspaceId, { onError: (error) => showError(error) })}
          >
            Open {invitation.workspaceName}
          </Button>
        )
      }
    >
      {invitation.status === "accepted" ? <p>This invitation was already accepted.</p> : null}
    </InvitationPanel>
  );
};

const ClosedInvitation = ({ message, title }: { message: string; title: string }) => (
  <InvitationPanel title={title} actions={<HomeButton />}>
    <p>{message}</p>
  </InvitationPanel>
);

/**
 * An invitation as its link shows it to someone signed in: join it, switch accounts, open a
 * workspace they're already in, or why it can't be used any more.
 */
export const InvitationView = ({
  email,
  invitation,
}: {
  /** The signed-in person's address. */
  email: string;
  invitation: InvitationDetails;
}) => {
  const [declined, setDeclined] = useState(false);
  if (declined) {
    return (
      <ClosedInvitation
        title="Invitation declined"
        message={`You won't join ${invitation.workspaceName}. ${invitation.inviterName} can invite you again if you change your mind.`}
      />
    );
  }
  const state = invitationState(invitation);
  switch (state) {
    case "accept": {
      return <AcceptInvitation invitation={invitation} onDeclined={() => setDeclined(true)} />;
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
