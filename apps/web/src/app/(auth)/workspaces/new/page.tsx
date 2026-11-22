import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { NEW_WORKSPACE_PATH, sameOriginPath } from "@repo/contract/workspace/workspace-paths";

import { firstSearchParam } from "@/auth/next-path";
import { requireUser } from "@/auth/require-user";
import { NewWorkspace } from "@/components/team/new-workspace";

export const metadata: Metadata = {
  title: "Create a workspace",
};

const Gate = async ({ searchParams }: Pick<PageProps<"/workspaces/new">, "searchParams">) => {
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
      <Gate searchParams={searchParams} />
    </Suspense>
  </div>
);

export default Page;
