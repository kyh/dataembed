import type { Metadata } from "next";
import { mayCall } from "@repo/contract/procedure-access";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { MembersView } from "@/components/team/members-view";
import { HydrateClient, orpc, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Members",
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/members">) => {
  const { workspace: slug } = await params;
  const { workspace } = await requireMember(slug, settingsHref(slug, "members"));
  await Promise.all([
    prefetchSettled(orpc.workspace.members.queryOptions({ input: { workspace: slug } })),
    mayCall(["workspace", "invitations"], workspace.role) &&
      prefetchSettled(orpc.workspace.invitations.queryOptions({ input: { workspace: slug } })),
  ]);

  return (
    <HydrateClient>
      <MembersView />
    </HydrateClient>
  );
};

export default Page;
