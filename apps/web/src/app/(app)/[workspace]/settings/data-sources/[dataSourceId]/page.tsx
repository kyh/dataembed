import { dataSourceSettingsHref, settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "#/auth/require-member.ts";
import { FailureState } from "#/components/app/error-state.tsx";
import { titleFromRead } from "#/lib/page-metadata.ts";
import { fetchQuery, fetchRead, HydrateClient, orpc, prefetch } from "#/orpc/server.tsx";

import { DataSourceDetail } from "../_components/data-source-detail.tsx";

export const generateMetadata = async ({
  params,
}: PageProps<"/[workspace]/settings/data-sources/[dataSourceId]">) => {
  const { dataSourceId, workspace } = await params;

  return await titleFromRead(
    async () =>
      await fetchQuery(
        orpc.dataSources.get.queryOptions({ input: { dataSource: dataSourceId, workspace } }),
      ),
    ({ dataSource }) => dataSource.name,
    "Data source",
  );
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/data-sources/[dataSourceId]">) => {
  const { dataSourceId, workspace } = await params;
  await requireMember(workspace, dataSourceSettingsHref(workspace, dataSourceId));
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));

  const source = await fetchRead(
    orpc.dataSources.get.queryOptions({ input: { dataSource: dataSourceId, workspace } }),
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
      <DataSourceDetail dataSourceId={dataSourceId} />
    </HydrateClient>
  );
};

export default Page;
