/**
 * Pages that need a signed-in user: the app's entry (`/workspaces`, which opens the workspace
 * used last, and `/workspaces/new`, which makes one) and every page of a workspace (`/<slug>/…`:
 * its home, objects, records and settings). Each still gates itself (`requireUser`,
 * `requireMember`); the proxy only redirects early when no session cookie is present at all.
 * `proxy.ts`'s matcher names the same paths as literals, since Next reads it statically.
 */
import { APP_ENTRY_PATH, workspaceOfPath } from "@repo/contract/workspace/workspace-paths";

import { isAtOrBelow } from "@/lib/paths";

/** True for the app's entry, a workspace's page, or any page below them. */
export const isProtectedPath = (pathname: string): pathname is `/${string}` =>
  isAtOrBelow(pathname, APP_ENTRY_PATH) || workspaceOfPath(pathname) !== null;

/** Where a signed-out visitor goes, carrying the page to return to. */
export const loginPathFor = (next: `/${string}`) => `/auth/login?next=${encodeURIComponent(next)}`;
