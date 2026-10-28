import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";

import { requireUser } from "@/auth/require-user";
import { NotFoundState } from "@/components/app/error-state";
import {
  fetchOrMissing,
  HydrateClient,
  orpc,
  prefetchSettled,
  TabWorkspaceGate,
} from "@/orpc/server";

import { PluginDetail } from "../_components/plugin-detail";

export const metadata: Metadata = {
  title: "Plugin",
};

interface PageProps {
  params: Promise<{ pluginId: string }>;
}

const Gated = async ({ params }: PageProps) => {
  const { pluginId } = await params;
  await requireUser(`/settings/plugins/${pluginId}`);
  // workspace.get settles first: the admin-only controls render from it (useIsWorkspaceAdmin).
  const [plugin] = await Promise.all([
    fetchOrMissing(orpc.plugins.get.queryOptions({ input: { pluginId } })),
    prefetchSettled(orpc.workspace.get.queryOptions({ input: {} })),
  ]);
  if (plugin.missing !== undefined) {
    return (
      <>
        <TabWorkspaceGate />
        <NotFoundState message={plugin.missing} withHeader={false} />
      </>
    );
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
