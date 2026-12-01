import {
  APP_ENTRY_PATH,
  NEW_WORKSPACE_PATH,
  workspacePath,
} from "@repo/contract/workspace/workspace-paths";
import { landingWorkspace } from "@repo/service/workspace/resolve-workspace";
import { redirect } from "next/navigation";

import { requireUser } from "#/auth/require-user.ts";

/**
 * The app's entry, where signing in lands: the workspace the person used last while they still
 * belong to it, else their oldest; with none, the page that makes one. A route handler, so the
 * answer is a 307 before any HTML: a page reads the session behind Suspense, after its shell went
 * out with a 200, and can only redirect in the browser.
 */
export const GET = async () => {
  const session = await requireUser({ next: APP_ENTRY_PATH });
  const workspace = await landingWorkspace(session);
  redirect(workspace === null ? NEW_WORKSPACE_PATH : workspacePath(workspace));
};
