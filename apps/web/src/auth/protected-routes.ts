import { APP_ENTRY_PATH, workspaceOfPath } from "@repo/contract/workspace/workspace-paths";

import { isAtOrBelow } from "#/lib/paths.ts";

export const isProtectedPath = (pathname: string): pathname is `/${string}` =>
  isAtOrBelow(pathname, APP_ENTRY_PATH) || workspaceOfPath(pathname) !== null;
