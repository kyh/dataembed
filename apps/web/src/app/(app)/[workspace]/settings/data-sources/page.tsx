import type { Metadata } from "next";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { DataSourceList } from "@/components/data-sources/data-source-list";
import { HydrateClient, orpc, prefetch } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Data sources",
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/data-sources">) => {
  const { workspace } = await params;
  await requireMember(workspace, settingsHref(workspace, "data-sources"));
  prefetch(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  // With no source the page offers the sample, opened at its first object once it exists.
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  return (
    <HydrateClient>
      <DataSourceList />
    </HydrateClient>
  );
};

export default Page;
