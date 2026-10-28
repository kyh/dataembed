import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";

import { requireUser } from "@/auth/require-user";
import { DataSourceList } from "@/components/data-sources/data-source-list";
import { HydrateClient, orpc, prefetch, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Data sources",
};

const Gated = async () => {
  await requireUser("/settings/data-sources");
  prefetch(orpc.dataSources.list.queryOptions({ input: {} }));
  // Settled before rendering: the admin-only controls render from it (useIsWorkspaceAdmin).
  await prefetchSettled(orpc.workspace.get.queryOptions({ input: {} }));
  return (
    <HydrateClient>
      <DataSourceList />
    </HydrateClient>
  );
};

const Page = () => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated />
  </Suspense>
);

export default Page;
