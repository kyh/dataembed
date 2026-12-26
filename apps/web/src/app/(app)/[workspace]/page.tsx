import { mayCall } from "@repo/contract/procedure-access";
import {
  PUBLIC_DEMO_PATH,
  PUBLIC_DEMO_SLUG,
  settingsHref,
  workspacePath,
} from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { requireMember } from "#/auth/require-member.ts";
import { HydrateClient, orpc, prefetch, prefetchLayoutSettled } from "#/orpc/server.tsx";

import { Home, HomeSkeleton } from "./_components/home.tsx";

export const metadata: Metadata = {
  title: "Home",
};

const HomeContent = async ({ params }: Pick<PageProps<"/[workspace]">, "params">) => {
  const { workspace } = await params;

  if (workspace === PUBLIC_DEMO_SLUG) {
    redirect(PUBLIC_DEMO_PATH);
  }

  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  prefetch(orpc.activity.feed.queryOptions({ input: { workspace } }));

  const [summary] = await Promise.all([
    requireMember(workspace, workspacePath(workspace)),
    prefetchLayoutSettled({ surface: "home", workspace }),
  ]);

  if (
    summary.dataSourceCount === 0 &&
    mayCall(["dataSources", "connect"], summary.workspace.role)
  ) {
    redirect(settingsHref(workspace, "data-sources"));
  }

  return (
    <HydrateClient>
      <Home />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]">) => (
  <Suspense fallback={<HomeSkeleton />}>
    <HomeContent params={params} />
  </Suspense>
);

export default Page;
