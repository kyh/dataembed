import type { Metadata } from "next";
import { Suspense } from "react";

import { requireUser } from "@/auth/require-user";
import { HomeView, HomeViewSkeleton } from "@/components/home/home-view";
import { HydrateClient, orpc, prefetch, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Home",
};

// The gate reads the session, so it streams in behind Suspense with the prefetches; the shell
// and the skeleton prerender.
const Gated = async () => {
  await requireUser("/home");
  prefetch(orpc.objects.list.queryOptions({ input: {} }));
  // Settled before rendering: the "Get started" steps depend on the viewer's role
  // (useIsWorkspaceAdmin).
  await prefetchSettled(orpc.workspace.get.queryOptions({ input: {} }));
  return (
    <HydrateClient>
      <HomeView />
    </HydrateClient>
  );
};

const Page = () => (
  <Suspense fallback={<HomeViewSkeleton />}>
    <Gated />
  </Suspense>
);

export default Page;
