import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";

import { requireUser } from "@/auth/require-user";
import { HydrateClient, orpc, prefetch } from "@/orpc/server";

import { AiSettingsView } from "./_components/ai-settings-view";

export const metadata: Metadata = {
  title: "AI & agents",
};

const Gated = async () => {
  await requireUser("/settings/ai");
  prefetch(orpc.ai.getSettings.queryOptions());
  prefetch(orpc.apiKeys.list.queryOptions());
  return (
    <HydrateClient>
      <AiSettingsView />
    </HydrateClient>
  );
};

const Page = () => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated />
  </Suspense>
);

export default Page;
