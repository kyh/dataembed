import type { Metadata } from "next";
import { Suspense } from "react";
import { workspacePath } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { HomeView, HomeViewSkeleton } from "@/components/home/home-view";
import { HydrateClient, prefetch, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Home",
};

interface PageProps {
  params: Promise<{ workspace: string }>;
}

// The gate reads the session and the URL, so it streams in behind Suspense with the prefetches;
// the skeleton prerenders.
const Gated = async ({ params }: PageProps) => {
  const { workspace } = await params;
  const orpc = await requireMember(workspace, workspacePath(workspace));
  prefetch(orpc.objects.list.queryOptions({ input: {} }));
  prefetch(orpc.records.activity.queryOptions({ input: {} }));
  // Settled before rendering: the "Get started" steps depend on the viewer's role
  // (useMayCall).
  await prefetchSettled(orpc.workspace.get.queryOptions({ input: {} }));
  return (
    <HydrateClient>
      <HomeView />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps) => (
  <Suspense fallback={<HomeViewSkeleton />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
