import { readAuthorizationRequest } from "@repo/service/connected-app/authorization-request";
import { pickOf } from "@repo/service/connected-app/workspace-pick";
import { Skeleton } from "@repo/ui/components/skeleton";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { oauthQueryOf } from "#/auth/next-path.ts";
import { requireUser } from "#/auth/require-user.ts";

import { ConsentForm } from "../_components/consent-form.tsx";
import { StartAgain } from "../_components/start-again.tsx";

export const metadata: Metadata = {
  title: "Connect an app",
};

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
      account={session.user.email}
      app={request.app}
      offlineAccess={request.offlineAccess}
      redirectTo={request.redirectTo}
      requested={request.scopes}
      workspace={pick.workspace}
    />
  );
};

const Page = ({ searchParams }: PageProps<"/oauth/consent">) => (
  <div className="flex w-full flex-col">
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <Consent searchParams={searchParams} />
    </Suspense>
  </div>
);

export default Page;
