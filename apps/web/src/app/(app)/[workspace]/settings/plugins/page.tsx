import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";

import { requireMember } from "#/auth/require-member.ts";
import { HydrateClient, orpc, prefetch } from "#/orpc/server.tsx";

import { PluginList } from "./_components/plugin-list.tsx";

export const metadata: Metadata = {
  title: "Plugins",
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/plugins">) => {
  const { workspace } = await params;
  await requireMember(workspace, settingsHref(workspace, "plugins"));
  prefetch(orpc.plugins.list.queryOptions({ input: { workspace } }));

  return (
    <HydrateClient>
      <PluginList />
    </HydrateClient>
  );
};

export default Page;
