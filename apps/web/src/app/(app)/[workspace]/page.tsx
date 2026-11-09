import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { HOME_FEED_SIZE } from "@repo/contract/activity/activity-schema";
import { mayCall } from "@repo/contract/procedure-access";
import { workspacePath } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { HomeView, HomeViewSkeleton } from "@/components/home/home-view";
import { fetchQuery, HydrateClient, orpc, prefetch, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Home",
};

// The gate reads the session and the URL, so it streams in behind Suspense with the prefetches;
// the skeleton prerenders. A workspace without data opens where it gets some, for those who may
// connect it, before the home's reads start; members see the home, which says so.
const Gated = async ({ params }: Pick<PageProps<"/[workspace]">, "params">) => {
  const { workspace } = await params;
  await requireMember(workspace, workspacePath(workspace));
  // Settled before rendering: the Customize button and the "Get started" steps depend on the
  // viewer's role (useMayCall).
  const summary = await fetchQuery(orpc.workspace.get.queryOptions({ input: { workspace } }));
  if (summary.dataSourceCount === 0 && mayCall(["dataSources", "create"], summary.workspace.role)) {
    redirect(workspacePath(workspace, "/connect"));
  }
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  prefetch(orpc.activity.list.queryOptions({ input: { limit: HOME_FEED_SIZE, workspace } }));
  // Settled too: the page's sections come from its layout.
  await prefetchSettled(orpc.layouts.get.queryOptions({ input: { surface: "home", workspace } }));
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
