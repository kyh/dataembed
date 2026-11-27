import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";

import { requireMember } from "@/auth/require-member";
import { HydrateClient } from "@/orpc/server";

import { AppearanceSettings } from "./_components/appearance-settings";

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
