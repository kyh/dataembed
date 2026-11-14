import type { Metadata } from "next";
import { dataSourceSettingsHref, settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { FailureState } from "@/components/app/error-state";
import { DataSourceDetail } from "@/components/data-sources/data-source-detail";
import { titleFromRead } from "@/lib/page-metadata";
import { fetchQuery, fetchRead, HydrateClient, orpc, prefetch } from "@/orpc/server";

export const generateMetadata = async ({
  params,
}: PageProps<"/[workspace]/settings/data-sources/[id]">): Promise<Metadata> => {
  const { id, workspace } = await params;
  return titleFromRead(
    () => fetchQuery(orpc.dataSources.get.queryOptions({ input: { dataSource: id, workspace } })),
    ({ dataSource }) => dataSource.name,
    "Data source",
  );
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/data-sources/[id]">) => {
  const { id, workspace } = await params;
  await requireMember(workspace, dataSourceSettingsHref(workspace, id));
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  const source = await fetchRead(
    orpc.dataSources.get.queryOptions({ input: { dataSource: id, workspace } }),
  );
  if (source.kind === "unavailable") {
    return (
      <FailureState
        failure={source.failure}
        back={{ href: settingsHref(workspace, "data-sources"), label: "All data sources" }}
        withHeader={false}
      />
    );
  }
  return (
    <HydrateClient>
      <DataSourceDetail id={id} />
    </HydrateClient>
  );
};

export default Page;
