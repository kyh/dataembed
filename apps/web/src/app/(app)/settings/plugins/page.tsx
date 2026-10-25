import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";

import { requireUser } from "@/auth/require-user";
import { HydrateClient, orpc, prefetch } from "@/orpc/server";

import { PluginList } from "./_components/plugin-list";

export const metadata: Metadata = {
  title: "Plugins",
};

const Gated = async () => {
  await requireUser("/settings/plugins");
  prefetch(orpc.plugins.list.queryOptions());
  return (
    <HydrateClient>
      <PluginList />
    </HydrateClient>
  );
};

const Page = () => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated />
  </Suspense>
);

export default Page;
