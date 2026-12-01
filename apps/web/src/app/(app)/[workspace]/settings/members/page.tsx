import { mayCall } from "@repo/contract/procedure-access";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";

import { requireMember } from "#/auth/require-member.ts";
import { HydrateClient, orpc, prefetchSettled } from "#/orpc/server.tsx";

import { MemberList } from "./_components/member-list.tsx";

export const metadata: Metadata = {
  title: "Members",
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/members">) => {
  const { workspace: slug } = await params;
  const { workspace } = await requireMember(slug, settingsHref(slug, "members"));
  await Promise.all([
    prefetchSettled(orpc.members.list.queryOptions({ input: { workspace: slug } })),
    mayCall(["invitations", "list"], workspace.role) &&
      prefetchSettled(orpc.invitations.list.queryOptions({ input: { workspace: slug } })),
  ]);

  return (
    <HydrateClient>
      <MemberList />
    </HydrateClient>
  );
};

export default Page;
