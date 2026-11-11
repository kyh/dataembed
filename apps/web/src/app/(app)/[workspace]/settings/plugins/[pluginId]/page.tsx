import type { Metadata } from "next";
import { pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { backHome, FailureState } from "@/components/app/error-state";
import { fetchRead, HydrateClient, orpc } from "@/orpc/server";

import { PluginDetail } from "../_components/plugin-detail";

export const metadata: Metadata = {
  title: "Plugin",
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/plugins/[pluginId]">) => {
  const { pluginId, workspace } = await params;
  await requireMember(workspace, pluginSettingsHref(workspace, pluginId));
  const plugin = await fetchRead(orpc.plugins.get.queryOptions({ input: { pluginId, workspace } }));
  if (plugin.kind === "unavailable") {
    return <FailureState failure={plugin.failure} back={backHome(workspace)} withHeader={false} />;
  }
  return (
    <HydrateClient>
      <PluginDetail pluginId={pluginId} />
    </HydrateClient>
  );
};

export default Page;
