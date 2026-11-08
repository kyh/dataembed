import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { mayCall } from "@repo/contract/procedure-access";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { pageOrigin } from "@/lib/agent/page-origin";
import { fetchQuery, HydrateClient, orpc, prefetch } from "@/orpc/server";

import { AiSettingsView } from "./_components/ai-settings-view";

export const metadata: Metadata = {
  title: "AI & agents",
};

// Members see their connected apps and the MCP setup; only admins get the API keys, which only
// they may list (and everyone's connected apps).
const Gated = async ({ params }: Pick<PageProps<"/[workspace]/settings/ai">, "params">) => {
  const { workspace: slug } = await params;
  await requireMember(slug, settingsHref(slug, "ai"));
  prefetch(orpc.connectedApps.list.queryOptions({ input: { workspace: slug } }));
  prefetch(orpc.approvals.list.queryOptions({ input: { workspace: slug } }));
  const [{ workspace }, origin] = await Promise.all([
    fetchQuery(orpc.workspace.get.queryOptions({ input: { workspace: slug } })),
    pageOrigin(),
  ]);
  if (mayCall(["apiKeys", "list"], workspace.role)) {
    prefetch(orpc.apiKeys.list.queryOptions({ input: { workspace: slug } }));
  }
  return (
    <HydrateClient>
      <AiSettingsView serverOrigin={origin} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]/settings/ai">) => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
