import { mayCall } from "@repo/contract/procedure-access";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { APP_URL } from "@repo/service/auth/app-url";
import type { Metadata } from "next";

import { requireMember } from "#/auth/require-member.ts";
import { HydrateClient, orpc, prefetch, prefetchSettled } from "#/orpc/server.tsx";

import { AiSettings } from "./_components/ai-settings.tsx";

export const metadata: Metadata = {
  title: "AI & agents",
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/ai">) => {
  const { workspace: slug } = await params;
  const { workspace } = await requireMember(slug, settingsHref(slug, "ai"));
  prefetch(orpc.connectedApps.list.queryOptions({ input: { workspace: slug } }));
  prefetch(orpc.approvals.list.queryOptions({ input: { workspace: slug } }));
  prefetch(orpc.allowances.list.queryOptions({ input: { workspace: slug } }));
  prefetch(orpc.ai.usage.queryOptions({ input: { workspace: slug } }));
  prefetch(orpc.automations.list.queryOptions({ input: { workspace: slug } }));
  prefetch(orpc.mcpServers.list.queryOptions({ input: { workspace: slug } }));
  await prefetchSettled(orpc.ai.models.queryOptions({ input: { workspace: slug } }));

  if (mayCall(["apiKeys", "list"], workspace.role)) {
    prefetch(orpc.apiKeys.list.queryOptions({ input: { workspace: slug } }));
  }

  return (
    <HydrateClient>
      <AiSettings origin={APP_URL} />
    </HydrateClient>
  );
};

export default Page;
