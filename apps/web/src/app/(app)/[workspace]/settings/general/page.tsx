import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";

import { requireMember } from "#/auth/require-member.ts";
import { HydrateClient } from "#/orpc/server.tsx";

import { WorkspaceGeneral } from "./_components/workspace-general.tsx";

export const metadata: Metadata = {
  title: "General",
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/general">) => {
  const { workspace } = await params;
  await requireMember(workspace, settingsHref(workspace, "general"));

  return (
    <HydrateClient>
      <WorkspaceGeneral />
    </HydrateClient>
  );
};

export default Page;
