import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";

import { requireUser } from "@/auth/require-user";
import { WorkspaceGeneral } from "@/components/team/workspace-general";
import { HydrateClient, orpc, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "General",
};

const Gated = async () => {
  await requireUser("/settings/workspace");
  // Settled before rendering: who may rename or delete renders from it.
  await prefetchSettled(orpc.workspace.get.queryOptions({ input: {} }));
  return (
    <HydrateClient>
      <WorkspaceGeneral />
    </HydrateClient>
  );
};

const Page = () => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated />
  </Suspense>
);

export default Page;
