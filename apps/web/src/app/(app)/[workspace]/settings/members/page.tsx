import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { mayCall } from "@repo/contract/procedure-access";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { MembersView } from "@/components/team/members-view";
import { pageOrigin } from "@/lib/agent/page-origin";
import { HydrateClient, orpc, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Members",
};

// Everyone sees the members; only owners and admins get the pending invitations, which only they
// may list. Every read settles first, so the server and the browser render the same controls.
const Gated = async ({ params }: Pick<PageProps<"/[workspace]/settings/members">, "params">) => {
  const { workspace: slug } = await params;
  const { workspace } = await requireMember(slug, settingsHref(slug, "members"));
  const [origin] = await Promise.all([
    pageOrigin(),
    prefetchSettled(orpc.workspace.members.queryOptions({ input: { workspace: slug } })),
    mayCall(["workspace", "invitations"], workspace.role) &&
      prefetchSettled(orpc.workspace.invitations.queryOptions({ input: { workspace: slug } })),
  ]);
  return (
    <HydrateClient>
      <MembersView origin={origin} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]/settings/members">) => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
