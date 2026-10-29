import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { NotFoundState } from "@/components/app/error-state";
import { fetchOrMissing, HydrateClient, prefetchSettled } from "@/orpc/server";

import { PluginDetail } from "../_components/plugin-detail";

export const metadata: Metadata = {
  title: "Plugin",
};

interface PageProps {
  params: Promise<{ pluginId: string; workspace: string }>;
}

const Gated = async ({ params }: PageProps) => {
  const { pluginId, workspace } = await params;
  const orpc = await requireMember(workspace, settingsHref(workspace, `plugins/${pluginId}`));
  // workspace.get settles first: the admin-only controls render from it (useMayCall).
  const [plugin] = await Promise.all([
    fetchOrMissing(orpc.plugins.get.queryOptions({ input: { pluginId } })),
    prefetchSettled(orpc.workspace.get.queryOptions({ input: {} })),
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

const Page = ({ params }: PageProps) => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
