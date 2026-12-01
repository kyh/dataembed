import { HOME_FEED_SIZE } from "@repo/contract/activity/activity-schema";
import { mayCall } from "@repo/contract/procedure-access";
import { settingsHref, workspacePath } from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { requireMember } from "#/auth/require-member.ts";
import { HydrateClient, orpc, prefetch, prefetchLayoutSettled } from "#/orpc/server.tsx";

import { Home, HomeSkeleton } from "./_components/home.tsx";

export const metadata: Metadata = {
  title: "Home",
};

const HomeContent = async ({ params }: Pick<PageProps<"/[workspace]">, "params">) => {
  const { workspace } = await params;
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  prefetch(orpc.activity.list.queryOptions({ input: { limit: HOME_FEED_SIZE, workspace } }));

  const [summary] = await Promise.all([
    requireMember(workspace, workspacePath(workspace)),
    prefetchLayoutSettled({ surface: "home", workspace }),
  ]);

  if (
    summary.dataSourceCount === 0 &&
    mayCall(["dataSources", "connect"], summary.workspace.role)
  ) {
    redirect(settingsHref(workspace, "data-sources"));
  }

  return (
    <HydrateClient>
      <Home />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]">) => (
  <Suspense fallback={<HomeSkeleton />}>
    <HomeContent params={params} />
  </Suspense>
);

export default Page;
