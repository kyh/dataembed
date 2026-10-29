import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { MembersView } from "@/components/team/members-view";
import { pageOrigin } from "@/lib/agent/page-origin";
import type { orpcIn } from "@/orpc/server";
import { fetchQuery, HydrateClient, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Members",
};

/**
 * Whether the viewer manages the team (owner or admin), from the members read already settled in
 * this request. False when that read failed: the view renders the failure itself.
 */
const managesTeam = async (orpc: ReturnType<typeof orpcIn>) => {
  try {
    const team = await fetchQuery(orpc.workspace.members.queryOptions({ input: {} }));
    return team.canInvite;
  } catch {
    return false;
  }
};

// Everyone sees the members; only owners and admins get the pending invitations, which only they
// may list. Every read settles first, so the server and the browser render the same controls.
const Gated = async ({ params }: Pick<PageProps<"/[workspace]/settings/members">, "params">) => {
  const { workspace } = await params;
  const orpc = await requireMember(workspace, settingsHref(workspace, "members"));
  const [origin] = await Promise.all([
    pageOrigin(),
    prefetchSettled(orpc.workspace.get.queryOptions({ input: {} })),
    prefetchSettled(orpc.workspace.members.queryOptions({ input: {} })),
  ]);
  if (await managesTeam(orpc)) {
    await prefetchSettled(orpc.workspace.invitations.queryOptions({ input: {} }));
  }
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
