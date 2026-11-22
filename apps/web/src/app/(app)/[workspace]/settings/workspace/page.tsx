import type { Metadata } from "next";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { HydrateClient } from "@/orpc/server";

import { WorkspaceGeneral } from "./_components/workspace-general";

export const metadata: Metadata = {
  title: "General",
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/workspace">) => {
  const { workspace } = await params;
  await requireMember(workspace, settingsHref(workspace, "workspace"));

  return (
    <HydrateClient>
      <WorkspaceGeneral />
    </HydrateClient>
  );
};

export default Page;
