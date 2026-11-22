import { NEW_WORKSPACE_PATH, sameOriginPath } from "@repo/contract/workspace/workspace-paths";
import { Skeleton } from "@repo/ui/components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { firstSearchParam } from "@/auth/next-path";
import { requireUser } from "@/auth/require-user";

import { NewWorkspace } from "./_components/new-workspace";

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
  <div className="mx-auto flex w-full flex-col justify-center px-4 sm:w-[380px] sm:px-0">
    <Suspense fallback={<Skeleton className="h-56 w-full" />}>
      <SignedInNewWorkspace searchParams={searchParams} />
    </Suspense>
  </div>
);

export default Page;
