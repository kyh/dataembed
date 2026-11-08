import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { ObjectList } from "@/components/objects/object-list";
import { HydrateClient, orpc, prefetch } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Objects",
};

const Gated = async ({ params }: Pick<PageProps<"/[workspace]/settings/objects">, "params">) => {
  const { workspace } = await params;
  await requireMember(workspace, settingsHref(workspace, "objects"));
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  prefetch(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  return (
    <HydrateClient>
      <ObjectList />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]/settings/objects">) => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
