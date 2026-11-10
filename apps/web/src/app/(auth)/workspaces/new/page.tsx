import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { NEW_WORKSPACE_PATH } from "@repo/contract/workspace/workspace-paths";

import { requireUser } from "@/auth/require-user";
import { NewWorkspace } from "@/components/team/new-workspace";

export const metadata: Metadata = {
  title: "Create a workspace",
};

const Gated = async () => {
  await requireUser({ next: NEW_WORKSPACE_PATH });
  return <NewWorkspace />;
};

const Page = () => (
  <div className="mx-auto flex w-full flex-col justify-center px-4 sm:w-[380px] sm:px-0">
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <Gated />
    </Suspense>
  </div>
);

export default Page;
