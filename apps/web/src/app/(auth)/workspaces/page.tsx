import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { landingWorkspace } from "@repo/service/workspace/resolve-workspace";
import {
  APP_ENTRY_PATH,
  NEW_WORKSPACE_PATH,
  workspacePath,
} from "@repo/contract/workspace/workspace-paths";

import { requireUser } from "@/auth/require-user";

export const metadata: Metadata = {
  title: "Your workspaces",
};

// The app's entry, where signing in lands: the workspace the person used last while they still
// belong to it, else their oldest; with none, the page that makes one. It reads the session, so
// it runs behind Suspense.
const Landing = async () => {
  const session = await requireUser({ next: APP_ENTRY_PATH });
  const workspace = await landingWorkspace(session);
  redirect(workspace === null ? NEW_WORKSPACE_PATH : workspacePath(workspace));
};

const Page = () => (
  <Suspense fallback={null}>
    <Landing />
  </Suspense>
);

export default Page;
