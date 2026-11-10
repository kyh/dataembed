import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { invitationPath } from "@repo/contract/workspace/workspace-paths";
import { buttonVariants } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";

import { authPageHref } from "@/auth/next-path";
import { HomeButton, InvitationPanel } from "@/components/team/invitation-panel";
import { InvitationView } from "@/components/team/invitation-view";
import { getSession } from "@/lib/auth-server";
import { fetchRead, HydrateClient, orpc } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Invitation",
};

/**
 * Signed out: no workspace details, just the ways in that come back here. Navigation is a link
 * styled as a button (not a button rendering a link), so assistive tech announces a link.
 */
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

// Not a protected path: a signed-out visitor sees how to get in. The invitation is read for the
// signed-in person whichever workspace they are in, so the page renders no workspace state.
const Invitation = async ({ params }: Pick<PageProps<"/invite/[id]">, "params">) => {
  const { id } = await params;
  const session = await getSession();
  if (!session?.user) {
    return <SignedOut id={id} />;
  }
  // Its read only refuses an unknown or malformed id.
  const invitation = await fetchRead(orpc.workspace.invitation.queryOptions({ input: { id } }));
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
    <Suspense
      fallback={
        <div className="flex flex-col items-center gap-3">
          <Skeleton className="h-7 w-64" />
          <Skeleton className="h-4 w-56" />
          <Skeleton className="mt-4 h-9 w-full" />
        </div>
      }
    >
      <Invitation params={params} />
    </Suspense>
  </div>
);

export default Page;
