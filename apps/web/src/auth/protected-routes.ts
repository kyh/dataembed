/**
 * Each page still gates itself (`requireUser`, `requireMember`); the proxy only redirects early
 * when no session cookie is present at all. `proxy.ts`'s matcher names the same paths as literals,
 * since Next reads it statically.
 */
import { APP_ENTRY_PATH, workspaceOfPath } from "@repo/contract/workspace/workspace-paths";

import { isAtOrBelow } from "@/lib/paths";

export const isProtectedPath = (pathname: string): pathname is `/${string}` =>
  isAtOrBelow(pathname, APP_ENTRY_PATH) || workspaceOfPath(pathname) !== null;

export const loginPathFor = (next: `/${string}`) => `/auth/login?next=${encodeURIComponent(next)}`;
