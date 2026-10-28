import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";

import { requireUser } from "@/auth/require-user";
import { ObjectList } from "@/components/objects/object-list";
import { HydrateClient, orpc, prefetch } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Objects",
};

const Gated = async () => {
  await requireUser("/settings/objects");
  prefetch(orpc.objects.list.queryOptions({ input: {} }));
  prefetch(orpc.dataSources.list.queryOptions({ input: {} }));
  return (
    <HydrateClient>
      <ObjectList />
    </HydrateClient>
  );
};

const Page = () => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated />
  </Suspense>
);

export default Page;
