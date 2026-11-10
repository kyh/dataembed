import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { backHome, FailureState } from "@/components/app/error-state";
import { fetchRead, HydrateClient, orpc, prefetchSettled } from "@/orpc/server";

import { PluginDetail } from "../_components/plugin-detail";

export const metadata: Metadata = {
  title: "Plugin",
};

const Gated = async ({
  params,
}: Pick<PageProps<"/[workspace]/settings/plugins/[pluginId]">, "params">) => {
  const { pluginId, workspace } = await params;
  await requireMember(workspace, pluginSettingsHref(workspace, pluginId));
  // workspace.get settles first: the admin-only controls render from it (useMayCall).
  const [plugin] = await Promise.all([
    fetchRead(orpc.plugins.get.queryOptions({ input: { pluginId, workspace } })),
    prefetchSettled(orpc.workspace.get.queryOptions({ input: { workspace } })),
  ]);
  if (plugin.kind === "unavailable") {
    return <FailureState failure={plugin.failure} back={backHome(workspace)} withHeader={false} />;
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
