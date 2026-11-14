import type { Metadata } from "next";
import { Suspense } from "react";
import { NEW_WORKSPACE_PATH } from "@repo/contract/workspace/workspace-paths";

import { requireUser } from "@/auth/require-user";
import { NewWorkspace } from "@/components/team/new-workspace";

export const metadata: Metadata = {
  title: "Create a workspace",
};

// The form needs no session, so it renders in the static shell; only the gate waits for the
// request, beside it, and renders nothing.
const Gate = async () => {
  await requireUser({ next: NEW_WORKSPACE_PATH });
  return null;
};

const Page = () => (
  <div className="mx-auto flex w-full flex-col justify-center px-4 sm:w-[380px] sm:px-0">
    <NewWorkspace />
    <Suspense fallback={null}>
      <Gate />
    </Suspense>
  </div>
);

export default Page;
