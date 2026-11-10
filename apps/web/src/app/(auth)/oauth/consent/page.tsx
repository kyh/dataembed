import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Skeleton } from "@repo/ui/components/skeleton";
import { readAuthorizationRequest } from "@repo/service/oauth/authorization-request";
import { pickOf } from "@repo/service/oauth/workspace-pick";

import { oauthQueryOf } from "@/auth/next-path";
import { requireUser } from "@/auth/require-user";
import { ConsentForm } from "@/components/oauth/consent-form";
import { StartAgain } from "@/components/oauth/start-again";

export const metadata: Metadata = {
  title: "Connect an app",
};

/**
 * The consent page of an app's OAuth sign-in: the app, the workspace it connects to and the
 * person's role there, and what it may do. Everything shown is read on the server from the
 * authorization's signed query (signed out, the person signs in first and comes back). A pick no
 * longer resolved (removed meanwhile, or in several now) goes back to the picker for the same
 * request.
 */
const Consent = async ({ searchParams }: Pick<PageProps<"/oauth/consent">, "searchParams">) => {
  const query = oauthQueryOf(await searchParams);
  const request = query === null ? null : await readAuthorizationRequest(query);
  if (query === null || request === null) {
    return <StartAgain />;
  }
  const session = await requireUser({ oauthQuery: query });
  const pick = await pickOf(session.user.id, query);
  if (pick.kind !== "picked") {
    redirect(`/oauth/workspace?${query}`);
  }
  return (
    <ConsentForm
      app={request.app}
      offlineAccess={request.offlineAccess}
      redirectTo={request.redirectTo}
      requested={request.scopes}
      workspace={pick.workspace}
    />
  );
};

const Page = ({ searchParams }: PageProps<"/oauth/consent">) => (
  <div className="mx-auto flex w-full flex-col justify-center px-4 sm:w-[440px] sm:px-0">
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <Consent searchParams={searchParams} />
    </Suspense>
  </div>
);

export default Page;
