import type { Metadata } from "next";
import { pluginSettingsHref, settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { FailureState } from "@/components/app/error-state";
import { titleFromRead } from "@/lib/page-metadata";
import { fetchQuery, fetchRead, HydrateClient, orpc } from "@/orpc/server";

import { PluginDetail } from "../_components/plugin-detail";

export const generateMetadata = async ({
  params,
}: PageProps<"/[workspace]/settings/plugins/[pluginId]">): Promise<Metadata> => {
  const { pluginId, workspace } = await params;
  return titleFromRead(
    () => fetchQuery(orpc.plugins.get.queryOptions({ input: { pluginId, workspace } })),
    ({ plugin }) => `${plugin.name} plugin`,
    "Plugin",
  );
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/plugins/[pluginId]">) => {
  const { pluginId, workspace } = await params;
  await requireMember(workspace, pluginSettingsHref(workspace, pluginId));
  const plugin = await fetchRead(orpc.plugins.get.queryOptions({ input: { pluginId, workspace } }));
  if (plugin.kind === "unavailable") {
    return (
      <FailureState
        failure={plugin.failure}
        back={{ href: settingsHref(workspace, "plugins"), label: "All plugins" }}
        withHeader={false}
      />
    );
  }
  return (
    <HydrateClient>
      <PluginDetail pluginId={pluginId} />
    </HydrateClient>
  );
};

export default Page;
