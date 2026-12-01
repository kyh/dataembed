import { pageHref } from "@repo/contract/workspace/workspace-paths";
import { Suspense } from "react";

import { requireMember } from "#/auth/require-member.ts";
import { backHome, FailureState } from "#/components/app/error-state.tsx";
import { titleFromRead } from "#/lib/page-metadata.ts";
import { fetchQuery, fetchRead, HydrateClient, orpc } from "#/orpc/server.tsx";
import {
  WorkspacePluginPage,
  WorkspacePluginPageSkeleton,
} from "#/plugin-host/workspace-plugin-page.tsx";

type Props = PageProps<"/[workspace]/pages/[pluginId]/[pageId]">;

export const generateMetadata = async ({ params }: Props) => {
  const { pageId, pluginId, workspace } = await params;

  return await titleFromRead(
    async () => await fetchQuery(orpc.plugins.get.queryOptions({ input: { pluginId, workspace } })),
    ({ plugin }) =>
      (plugin.origin === "workspace"
        ? plugin.pages.find((page) => page.id === pageId)?.title
        : undefined) ?? plugin.name,
    "Page",
  );
};

const PageContent = async ({ params }: Pick<Props, "params">) => {
  const { pageId, pluginId, workspace } = await params;
  await requireMember(workspace, pageHref(workspace, pluginId, pageId));

  const detail = await fetchRead(orpc.plugins.get.queryOptions({ input: { pluginId, workspace } }));

  if (detail.kind === "unavailable") {
    return <FailureState failure={detail.failure} back={backHome(workspace)} withHeader />;
  }

  return (
    <HydrateClient>
      <WorkspacePluginPage pageId={pageId} pluginId={pluginId} />
    </HydrateClient>
  );
};

const Page = ({ params }: Props) => (
  <Suspense fallback={<WorkspacePluginPageSkeleton />}>
    <PageContent params={params} />
  </Suspense>
);

export default Page;
