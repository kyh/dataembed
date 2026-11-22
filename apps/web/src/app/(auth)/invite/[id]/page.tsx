import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { invitationPath } from "@repo/contract/workspace/workspace-paths";
import { buttonVariants } from "@repo/ui/components/button";

import { authPageHref } from "@/auth/next-path";
import {
  HomeButton,
  InvitationPanel,
  InvitationPanelSkeleton,
} from "@/components/team/invitation-panel";
import { InvitationView } from "@/components/team/invitation-view";
import { getSession } from "@/lib/auth-server";
import { fetchRead, HydrateClient, orpc } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Invitation",
};

const SignedOut = ({ id }: { id: string }) => {
  const back = invitationPath(id);

  return (
    <InvitationPanel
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
    </InvitationPanel>
  );
};

const Missing = () => (
  <InvitationPanel title="This invitation doesn't exist" actions={<HomeButton />}>
    <p>The link may be incomplete. Ask whoever invited you to send it again.</p>
  </InvitationPanel>
);

const Invitation = async ({ params }: Pick<PageProps<"/invite/[id]">, "params">) => {
  const { id } = await params;
  const session = await getSession();

  if (!session?.user) {
    return <SignedOut id={id} />;
  }

  const invitation = await fetchRead(
    orpc.invitations.get.queryOptions({ input: { invitationId: id } }),
  );

  if (invitation.kind === "unavailable") {
    return <Missing />;
  }

  return (
    <HydrateClient>
      <InvitationView email={session.user.email} id={id} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/invite/[id]">) => (
  <div className="mx-auto flex w-full flex-col justify-center px-4 sm:w-[380px] sm:px-0">
    <Suspense fallback={<InvitationPanelSkeleton />}>
      <Invitation params={params} />
    </Suspense>
  </div>
);

export default Page;
