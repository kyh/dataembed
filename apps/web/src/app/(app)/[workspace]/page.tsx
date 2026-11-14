import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { HOME_FEED_SIZE } from "@repo/contract/activity/activity-schema";
import { mayCall } from "@repo/contract/procedure-access";
import { settingsHref, workspacePath } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { HomeView, HomeViewSkeleton } from "@/components/home/home-view";
import { HydrateClient, orpc, prefetch, prefetchLayoutSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Home",
};

// The gate reads the session and the URL, so it streams in behind Suspense with the prefetches;
// the skeleton prerenders. A workspace without data opens where it gets some, for those who may
// connect it; members see the home, which says so. The reads start with the gate, not after it:
// each is member-gated, and the gate's not-found aborts the render. The layout settles, since the
// page's sections come from it.
const Gated = async ({ params }: Pick<PageProps<"/[workspace]">, "params">) => {
  const { workspace } = await params;
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  prefetch(orpc.activity.list.queryOptions({ input: { limit: HOME_FEED_SIZE, workspace } }));
  const [summary] = await Promise.all([
    requireMember(workspace, workspacePath(workspace)),
    prefetchLayoutSettled({ surface: "home", workspace }),
  ]);
  if (summary.dataSourceCount === 0 && mayCall(["dataSources", "create"], summary.workspace.role)) {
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
