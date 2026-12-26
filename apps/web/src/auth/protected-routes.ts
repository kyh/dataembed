import {
  APP_ENTRY_PATH,
  PUBLIC_DEMO_SLUG,
  workspaceOfPath,
} from "@repo/contract/workspace/workspace-paths";

import { isAtOrBelow } from "#/lib/paths.ts";

const needsAccount = (workspace: string | null) =>
  workspace !== null && workspace !== PUBLIC_DEMO_SLUG;

/** Every workspace's pages but the public demo's, which anyone may open. */
export const isProtectedPath = (pathname: string): pathname is `/${string}` =>
  isAtOrBelow(pathname, APP_ENTRY_PATH) || needsAccount(workspaceOfPath(pathname));
