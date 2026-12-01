import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { APP_URL } from "@repo/service/auth/app-url";
import type { Metadata } from "next";

import { requireMember } from "#/auth/require-member.ts";
import { HydrateClient, orpc, prefetch } from "#/orpc/server.tsx";

import { DataSourceList } from "./_components/data-source-list.tsx";

export const metadata: Metadata = {
  title: "Data sources",
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/data-sources">) => {
  const { workspace } = await params;
  await requireMember(workspace, settingsHref(workspace, "data-sources"));
  prefetch(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));

  return (
    <HydrateClient>
      <DataSourceList origin={APP_URL} />
    </HydrateClient>
  );
};

export default Page;
