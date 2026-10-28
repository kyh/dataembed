import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Skeleton } from "@repo/ui/components/skeleton";
import { readConsentRequest } from "@repo/service/oauth/authorization-request";

import type { PageSearchParams } from "@/app/(auth)/_components/next-path";
import { authPageHref, oauthQueryOf } from "@/app/(auth)/_components/next-path";
import { ConsentForm } from "@/components/oauth/consent-form";
import { StartAgain } from "@/components/oauth/start-again";
import { getSession } from "@/lib/auth-server";

export const metadata: Metadata = {
  title: "Connect an app",
};

interface PageProps {
  searchParams: Promise<PageSearchParams>;
}

/**
 * The consent page of an app's OAuth sign-in: the app, the workspace it connects to and the
 * person's role there, and what it may do. Everything shown is read on the server from the
 * authorization's signed query (signed out, the person signs in first and comes back).
 */
const Consent = async ({ searchParams }: PageProps) => {
  const query = oauthQueryOf(await searchParams);
  if (query === null) {
    return <StartAgain />;
  }
  const session = await getSession();
  if (!session?.user) {
    redirect(authPageHref("/auth/login", null, query));
  }
  const request = await readConsentRequest(session, query);
  if (!request.ok) {
    return <StartAgain />;
  }
  return (
    <ConsentForm
      app={request.app}
      offlineAccess={request.offlineAccess}
      redirectTo={request.redirectTo}
      requested={request.scopes}
      workspace={request.workspace}
    />
  );
};

const Page = ({ searchParams }: PageProps) => (
  <div className="mx-auto flex w-full flex-col justify-center px-4 sm:w-[440px] sm:px-0">
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <Consent searchParams={searchParams} />
    </Suspense>
  </div>
);

export default Page;
