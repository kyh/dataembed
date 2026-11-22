import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { HOME_FEED_SIZE } from "@repo/contract/activity/activity-schema";
import { mayCall } from "@repo/contract/procedure-access";
import { settingsHref, workspacePath } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { HomeView, HomeViewSkeleton } from "./_components/home-view";
import { HydrateClient, orpc, prefetch, prefetchLayoutSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Home",
};

const Gated = async ({ params }: Pick<PageProps<"/[workspace]">, "params">) => {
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
      <HomeView />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]">) => (
  <Suspense fallback={<HomeViewSkeleton />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
