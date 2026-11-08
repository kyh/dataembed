import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { HydrateClient, orpc, prefetch, prefetchSettled } from "@/orpc/server";

import { PluginList } from "./_components/plugin-list";

export const metadata: Metadata = {
  title: "Plugins",
};

const Gated = async ({ params }: Pick<PageProps<"/[workspace]/settings/plugins">, "params">) => {
  const { workspace } = await params;
  await requireMember(workspace, settingsHref(workspace, "plugins"));
  prefetch(orpc.plugins.list.queryOptions({ input: { workspace } }));
  // Settled before rendering: the admin-only controls render from it (useMayCall).
  await prefetchSettled(orpc.workspace.get.queryOptions({ input: { workspace } }));
  return (
    <HydrateClient>
      <PluginList />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]/settings/plugins">) => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
