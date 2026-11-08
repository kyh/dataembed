import type { Metadata } from "next";
import { Suspense } from "react";
import { HOME_FEED_SIZE } from "@repo/contract/activity/activity-schema";
import { workspacePath } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { HomeView, HomeViewSkeleton } from "@/components/home/home-view";
import { HydrateClient, orpc, prefetch, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Home",
};

// The gate reads the session and the URL, so it streams in behind Suspense with the prefetches;
// the skeleton prerenders.
const Gated = async ({ params }: Pick<PageProps<"/[workspace]">, "params">) => {
  const { workspace } = await params;
  await requireMember(workspace, workspacePath(workspace));
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  prefetch(orpc.activity.list.queryOptions({ input: { limit: HOME_FEED_SIZE, workspace } }));
  // Settled before rendering: the page's sections come from its layout, and the Customize button
  // and the "Get started" steps depend on the viewer's role (useMayCall).
  await Promise.all([
    prefetchSettled(orpc.workspace.get.queryOptions({ input: { workspace } })),
    prefetchSettled(orpc.layouts.get.queryOptions({ input: { surface: "home", workspace } })),
  ]);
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
