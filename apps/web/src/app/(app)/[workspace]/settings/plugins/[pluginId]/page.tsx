import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { NotFoundState } from "@/components/app/error-state";
import { fetchOrMissing, HydrateClient, orpc, prefetchSettled } from "@/orpc/server";

import { PluginDetail } from "../_components/plugin-detail";

export const metadata: Metadata = {
  title: "Plugin",
};

const Gated = async ({
  params,
}: Pick<PageProps<"/[workspace]/settings/plugins/[pluginId]">, "params">) => {
  const { pluginId, workspace } = await params;
  await requireMember(workspace, settingsHref(workspace, `plugins/${pluginId}`));
  // workspace.get settles first: the admin-only controls render from it (useMayCall).
  const [plugin] = await Promise.all([
    fetchOrMissing(orpc.plugins.get.queryOptions({ input: { pluginId, workspace } })),
    prefetchSettled(orpc.workspace.get.queryOptions({ input: { workspace } })),
  ]);
  if (plugin.missing !== undefined) {
    return <NotFoundState message={plugin.missing} withHeader={false} workspace={workspace} />;
  }
  return (
    <HydrateClient>
      <PluginDetail pluginId={pluginId} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]/settings/plugins/[pluginId]">) => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
