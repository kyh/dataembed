import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";

import { requireUser } from "@/auth/require-user";
import { MembersView } from "@/components/team/members-view";
import { pageOrigin } from "@/lib/agent/page-origin";
import { fetchQuery, HydrateClient, orpc, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Members",
};

/**
 * Whether the viewer manages the team (owner or admin), from the members read already settled in
 * this request. False when that read failed: the view renders the failure itself.
 */
const managesTeam = async () => {
  try {
    const team = await fetchQuery(orpc.workspace.members.queryOptions({ input: {} }));
    return team.canInvite;
  } catch {
    return false;
  }
};

// Everyone sees the members; only owners and admins get the pending invitations, which only they
// may list. Every read settles first, so the server and the browser render the same controls.
const Gated = async () => {
  await requireUser("/settings/members");
  const [origin] = await Promise.all([
    pageOrigin(),
    prefetchSettled(orpc.workspace.get.queryOptions({ input: {} })),
    prefetchSettled(orpc.workspace.members.queryOptions({ input: {} })),
  ]);
  if (await managesTeam()) {
    await prefetchSettled(orpc.workspace.invitations.queryOptions({ input: {} }));
  }
  return (
    <HydrateClient>
      <MembersView origin={origin} />
    </HydrateClient>
  );
};

const Page = () => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated />
  </Suspense>
);

export default Page;
