import { ORPCError } from "@orpc/client";

import { isStaleWorkspaceError } from "@/orpc/stale-workspace";

/**
 * How a page's failed read is shown:
 * - `missing`: an unknown or malformed id or slug — "Not found", nothing to retry.
 * - `forbidden`: the person may not see this — "Not allowed", nothing to retry.
 * - `stale`: the tab is out of date (the workspace it shows changed) — reload it.
 * - `unexpected`: anything else — a retry usually fixes it.
 */
type RouteErrorKind = "forbidden" | "missing" | "stale" | "unexpected";

const KINDS: ReadonlyMap<string, RouteErrorKind> = new Map([
  ["BAD_REQUEST", "missing"],
  ["FORBIDDEN", "forbidden"],
  ["NOT_FOUND", "missing"],
]);

export const routeErrorKind = (error: Error): RouteErrorKind => {
  if (isStaleWorkspaceError(error)) {
    return "stale";
  }
  return error instanceof ORPCError ? (KINDS.get(error.code) ?? "unexpected") : "unexpected";
};

/** What a malformed id or slug shows: the input validation details mean nothing to a person. */
export const MALFORMED_LINK_MESSAGE = "This page doesn't exist. Check the link and try again.";

/**
 * The message of a "Not found" page: the service's own for an unknown id or slug (it is already
 * plain), the fixed copy for a malformed one (BAD_REQUEST).
 */
export const missingMessage = (error: Error): string =>
  error instanceof ORPCError && error.code === "BAD_REQUEST"
    ? MALFORMED_LINK_MESSAGE
    : error.message;
