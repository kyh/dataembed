import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";

import { requireUser } from "@/auth/require-user";
import { DataSourceDetail } from "@/components/data-sources/data-source-detail";
import { HydrateClient, orpc, prefetch } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Data source",
};

interface PageProps {
  params: Promise<{ id: string }>;
}

const Gated = async ({ params }: PageProps) => {
  const { id } = await params;
  await requireUser(`/settings/data-sources/${id}`);
  prefetch(orpc.dataSources.get.queryOptions({ input: { id } }));
  prefetch(orpc.objects.list.queryOptions());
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
