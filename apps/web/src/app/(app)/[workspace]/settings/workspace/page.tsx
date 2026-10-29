import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { WorkspaceGeneral } from "@/components/team/workspace-general";
import { HydrateClient, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "General",
};

interface PageProps {
  params: Promise<{ workspace: string }>;
}

const Gated = async ({ params }: PageProps) => {
  const { workspace } = await params;
  const orpc = await requireMember(workspace, settingsHref(workspace, "workspace"));
  // Settled before rendering: who may rename or delete renders from it.
  await prefetchSettled(orpc.workspace.get.queryOptions({ input: {} }));
  return (
    <HydrateClient>
      <WorkspaceGeneral />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps) => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
