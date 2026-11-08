import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { DataSourceList } from "@/components/data-sources/data-source-list";
import { HydrateClient, orpc, prefetch, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Data sources",
};

const Gated = async ({
  params,
}: Pick<PageProps<"/[workspace]/settings/data-sources">, "params">) => {
  const { workspace } = await params;
  await requireMember(workspace, settingsHref(workspace, "data-sources"));
  prefetch(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  // With no source the page offers the sample, opened at its first object once it exists.
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  // Settled before rendering: the admin-only controls render from it (useMayCall).
  await prefetchSettled(orpc.workspace.get.queryOptions({ input: { workspace } }));
  return (
    <HydrateClient>
      <DataSourceList />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]/settings/data-sources">) => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
