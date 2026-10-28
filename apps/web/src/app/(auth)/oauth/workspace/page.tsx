import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Skeleton } from "@repo/ui/components/skeleton";
import { readAuthorizationRequest } from "@repo/service/oauth/authorization-request";

import type { PageSearchParams } from "@/app/(auth)/_components/next-path";
import { authPageHref, oauthQueryOf } from "@/app/(auth)/_components/next-path";
import { StartAgain } from "@/components/oauth/start-again";
import { WorkspacePicker } from "@/components/oauth/workspace-picker";
import { getSession } from "@/lib/auth-server";
import { fetchQuery, orpc } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Choose a workspace",
};

interface PageProps {
  searchParams: Promise<PageSearchParams>;
}

/**
 * Where an app's OAuth sign-in stops when the person has several workspaces: they pick the one the
 * app connects to (signed out, they sign in first and come back). The signed query is the
 * authorization's; without a valid one there is nothing to continue.
 */
const Picker = async ({ searchParams }: PageProps) => {
  const query = oauthQueryOf(await searchParams);
  if (query === null) {
    return <StartAgain />;
  }
  const session = await getSession();
  if (!session?.user) {
    redirect(authPageHref("/auth/login", null, query));
  }
  const request = await readAuthorizationRequest(query);
  if (!request) {
    return <StartAgain />;
  }
  const { workspaces } = await fetchQuery(orpc.workspace.list.queryOptions({ input: {} }));
  return (
    <WorkspacePicker app={request.app} redirectTo={request.redirectTo} workspaces={workspaces} />
  );
};

const Page = ({ searchParams }: PageProps) => (
  <div className="mx-auto flex w-full flex-col justify-center px-4 sm:w-[400px] sm:px-0">
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <Picker searchParams={searchParams} />
    </Suspense>
  </div>
);

export default Page;
