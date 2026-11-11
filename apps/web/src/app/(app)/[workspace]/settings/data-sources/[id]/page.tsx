import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { dataSourceSettingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { backHome, FailureState } from "@/components/app/error-state";
import { DataSourceDetail } from "@/components/data-sources/data-source-detail";
import { fetchRead, HydrateClient, orpc, prefetch } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Data source",
};

const Gated = async ({
  params,
}: Pick<PageProps<"/[workspace]/settings/data-sources/[id]">, "params">) => {
  const { id, workspace } = await params;
  await requireMember(workspace, dataSourceSettingsHref(workspace, id));
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  const source = await fetchRead(
    orpc.dataSources.get.queryOptions({ input: { dataSource: id, workspace } }),
  );
  if (source.kind === "unavailable") {
    return <FailureState failure={source.failure} back={backHome(workspace)} withHeader={false} />;
  }
  return (
    <HydrateClient>
      <DataSourceDetail id={id} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]/settings/data-sources/[id]">) => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
