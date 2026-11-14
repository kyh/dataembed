import type { Metadata } from "next";
import { mayCall } from "@repo/contract/procedure-access";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { APP_URL } from "@repo/service/auth/app-url";

import { requireMember } from "@/auth/require-member";
import { HydrateClient, orpc, prefetch, prefetchSettled } from "@/orpc/server";

import { AiSettingsView } from "./_components/ai-settings-view";

export const metadata: Metadata = {
  title: "AI & agents",
};

// Members see their connected apps and the MCP setup; only admins get the API keys, which only
// they may list (and everyone's connected apps).
const Page = async ({ params }: PageProps<"/[workspace]/settings/ai">) => {
  const { workspace: slug } = await params;
  const { workspace } = await requireMember(slug, settingsHref(slug, "ai"));
  prefetch(orpc.connectedApps.list.queryOptions({ input: { workspace: slug } }));
  prefetch(orpc.approvals.list.queryOptions({ input: { workspace: slug } }));
  prefetch(orpc.approvals.allowances.queryOptions({ input: { workspace: slug } }));
  // Settled: the panel reads it without suspending, so a failure renders the same on both sides.
  await prefetchSettled(orpc.ai.models.queryOptions({ input: { workspace: slug } }));
  if (mayCall(["apiKeys", "list"], workspace.role)) {
    prefetch(orpc.apiKeys.list.queryOptions({ input: { workspace: slug } }));
  }
  return (
    <HydrateClient>
      <AiSettingsView origin={APP_URL} />
    </HydrateClient>
  );
};

export default Page;
