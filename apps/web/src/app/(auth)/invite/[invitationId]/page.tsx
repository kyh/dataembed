import { invitationPath } from "@repo/contract/workspace/workspace-paths";
import { buttonVariants } from "@repo/ui/components/button";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { getSession } from "@/auth/auth-server";
import { authPageHref } from "@/auth/next-path";
import { fetchRead, HydrateClient, orpc } from "@/orpc/server";

import { HomeButton, InvitationCard, InvitationCardSkeleton } from "./_components/invitation-card";
import { InvitationPage } from "./_components/invitation-page";

export const metadata: Metadata = {
  title: "Invitation",
};

const SignedOut = ({ invitationId }: { invitationId: string }) => {
  const back = invitationPath(invitationId);

  return (
    <InvitationCard
      title="You've been invited to a Dataembed workspace"
      actions={
        <>
          <Link href={authPageHref("/auth/login", back)} className={buttonVariants()}>
            Sign in
          </Link>
          <Link
            href={authPageHref("/auth/register", back)}
            className={buttonVariants({ variant: "outline" })}
          >
            Create account
          </Link>
        </>
      }
    >
      <p>
        Sign in, or create an account, with the address the invitation was sent to. You&apos;ll come
        back here to accept it.
      </p>
    </InvitationCard>
  );
};

const Missing = () => (
  <InvitationCard title="This invitation doesn't exist" actions={<HomeButton />}>
    <p>The link may be incomplete. Ask whoever invited you to send it again.</p>
  </InvitationCard>
);

const Invitation = async ({ params }: Pick<PageProps<"/invite/[invitationId]">, "params">) => {
  const { invitationId } = await params;
  const session = await getSession();

  if (!session?.user) {
    return <SignedOut invitationId={invitationId} />;
  }

  const invitation = await fetchRead(
    orpc.invitations.get.queryOptions({ input: { invitationId } }),
  );

  if (invitation.kind === "unavailable") {
    return <Missing />;
  }

  return (
    <HydrateClient>
      <InvitationPage email={session.user.email} invitationId={invitationId} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/invite/[invitationId]">) => (
  <div className="mx-auto flex w-full flex-col justify-center px-4 sm:w-[380px] sm:px-0">
    <Suspense fallback={<InvitationCardSkeleton />}>
      <Invitation params={params} />
    </Suspense>
  </div>
);

export default Page;
