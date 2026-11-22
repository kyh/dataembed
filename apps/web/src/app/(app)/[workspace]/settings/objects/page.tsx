import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";

import { requireMember } from "@/auth/require-member";
import { HydrateClient, orpc, prefetch } from "@/orpc/server";

import { ObjectList } from "./_components/object-list";

export const metadata: Metadata = {
  title: "Objects",
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/objects">) => {
  const { workspace } = await params;
  await requireMember(workspace, settingsHref(workspace, "objects"));
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  prefetch(orpc.dataSources.list.queryOptions({ input: { workspace } }));

  return (
    <HydrateClient>
      <ObjectList />
    </HydrateClient>
  );
};

export default Page;
