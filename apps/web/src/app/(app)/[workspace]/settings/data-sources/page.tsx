import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { DataSourceList } from "@/components/data-sources/data-source-list";
import { HydrateClient, prefetch, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Data sources",
};

interface PageProps {
  params: Promise<{ workspace: string }>;
}

const Gated = async ({ params }: PageProps) => {
  const { workspace } = await params;
  const orpc = await requireMember(workspace, settingsHref(workspace, "data-sources"));
  prefetch(orpc.dataSources.list.queryOptions({ input: {} }));
  // Settled before rendering: the admin-only controls render from it (useMayCall).
  await prefetchSettled(orpc.workspace.get.queryOptions({ input: {} }));
  return (
    <HydrateClient>
      <DataSourceList />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps) => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
