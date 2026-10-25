import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";

import { requireUser } from "@/auth/require-user";
import { pageOrigin } from "@/lib/agent/page-origin";
import { isAdminRole } from "@/lib/workspace-role";
import { fetchQuery, HydrateClient, orpc, prefetch } from "@/orpc/server";

import { AiSettingsView } from "./_components/ai-settings-view";

export const metadata: Metadata = {
  title: "AI & agents",
};

// Members see the model settings read-only and the MCP setup; only admins get the API keys,
// which only they may list.
const Gated = async () => {
  await requireUser("/settings/ai");
  prefetch(orpc.ai.getSettings.queryOptions());
  const [{ workspace }, origin] = await Promise.all([
    fetchQuery(orpc.workspace.get.queryOptions()),
    pageOrigin(),
  ]);
  if (isAdminRole(workspace.role)) {
    prefetch(orpc.apiKeys.list.queryOptions());
  }
  return (
    <HydrateClient>
      <AiSettingsView serverOrigin={origin} />
    </HydrateClient>
  );
};

const Page = () => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated />
  </Suspense>
);

export default Page;
