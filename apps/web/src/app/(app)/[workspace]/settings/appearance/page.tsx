import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";

import { requireMember } from "#/auth/require-member.ts";
import { HydrateClient } from "#/orpc/server.tsx";

import { AppearanceSettings } from "./_components/appearance-settings.tsx";

export const metadata: Metadata = {
  title: "Appearance",
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/appearance">) => {
  const { workspace } = await params;
  await requireMember(workspace, settingsHref(workspace, "appearance"));

  return (
    <HydrateClient>
      <AppearanceSettings />
    </HydrateClient>
  );
};

export default Page;
