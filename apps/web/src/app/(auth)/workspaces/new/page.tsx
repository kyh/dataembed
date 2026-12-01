import { NEW_WORKSPACE_PATH, sameOriginPath } from "@repo/contract/workspace/workspace-paths";
import { Skeleton } from "@repo/ui/components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { firstSearchParam } from "#/auth/next-path.ts";
import { requireUser } from "#/auth/require-user.ts";

import { NewWorkspace } from "./_components/new-workspace.tsx";

export const metadata: Metadata = {
  title: "Create a workspace",
};

const SignedInNewWorkspace = async ({
  searchParams,
}: Pick<PageProps<"/workspaces/new">, "searchParams">) => {
  const asked = await searchParams;
  const next = sameOriginPath(firstSearchParam(asked.next) ?? "");

  await requireUser({
    next:
      next === null ? NEW_WORKSPACE_PATH : `${NEW_WORKSPACE_PATH}?next=${encodeURIComponent(next)}`,
  });

  return <NewWorkspace next={next} />;
};

const Page = ({ searchParams }: PageProps<"/workspaces/new">) => (
  <div className="flex w-full flex-col">
    <Suspense fallback={<Skeleton className="h-56 w-full" />}>
      <SignedInNewWorkspace searchParams={searchParams} />
    </Suspense>
  </div>
);

export default Page;
