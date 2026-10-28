import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";

import { requireUser } from "@/auth/require-user";
import { NotFoundState } from "@/components/app/error-state";
import { DataSourceDetail } from "@/components/data-sources/data-source-detail";
import {
  fetchOrMissing,
  HydrateClient,
  orpc,
  prefetch,
  prefetchSettled,
  TabWorkspaceGate,
} from "@/orpc/server";

export const metadata: Metadata = {
  title: "Data source",
};

interface PageProps {
  params: Promise<{ id: string }>;
}

const Gated = async ({ params }: PageProps) => {
  const { id } = await params;
  await requireUser(`/settings/data-sources/${id}`);
  prefetch(orpc.objects.list.queryOptions({ input: {} }));
  // workspace.get settles first: the admin-only controls render from it (useIsWorkspaceAdmin).
  const [source] = await Promise.all([
    fetchOrMissing(orpc.dataSources.get.queryOptions({ input: { dataSource: id } })),
    prefetchSettled(orpc.workspace.get.queryOptions({ input: {} })),
  ]);
  if (source.missing !== undefined) {
    return (
      <>
        <TabWorkspaceGate />
        <NotFoundState message={source.missing} withHeader={false} />
      </>
    );
  }
  return (
    <HydrateClient>
      <DataSourceDetail id={id} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps) => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
