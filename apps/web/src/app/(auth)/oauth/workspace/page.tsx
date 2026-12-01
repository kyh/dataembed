import { readAuthorizationRequest } from "@repo/service/connected-app/authorization-request";
import { authorizeWithWorkspace } from "@repo/service/connected-app/workspace-pick";
import { landingWorkspace } from "@repo/service/workspace/resolve-workspace";
import { Skeleton } from "@repo/ui/components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { oauthQueryOf } from "#/auth/next-path.ts";
import { requireUser } from "#/auth/require-user.ts";
import { fetchQuery, orpc } from "#/orpc/server.tsx";

import { StartAgain } from "../_components/start-again.tsx";
import { WorkspacePicker } from "../_components/workspace-picker.tsx";

export const metadata: Metadata = {
  title: "Choose a workspace",
};

const Picker = async ({ searchParams }: Pick<PageProps<"/oauth/workspace">, "searchParams">) => {
  const query = oauthQueryOf(await searchParams);
  const request = query === null ? null : await readAuthorizationRequest(query);

  if (query === null || request === null) {
    return <StartAgain />;
  }

  const session = await requireUser({ oauthQuery: query });

  const [{ workspaces }, lastUsed] = await Promise.all([
    fetchQuery(orpc.workspaces.list.queryOptions({ input: {} })),
    landingWorkspace(session),
  ]);

  return (
    <WorkspacePicker
      app={request.app}
      preselected={lastUsed}
      redirectTo={request.redirectTo}
      workspaces={workspaces.map((workspace) => ({
        ...workspace,
        href: authorizeWithWorkspace(query, workspace.slug),
      }))}
    />
  );
};

const Page = ({ searchParams }: PageProps<"/oauth/workspace">) => (
  <div className="flex w-full flex-col">
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <Picker searchParams={searchParams} />
    </Suspense>
  </div>
);

export default Page;
