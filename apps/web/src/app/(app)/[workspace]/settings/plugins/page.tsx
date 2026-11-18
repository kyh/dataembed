import type { Metadata } from "next";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { HydrateClient, orpc, prefetch } from "@/orpc/server";

import { PluginList } from "./_components/plugin-list";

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
