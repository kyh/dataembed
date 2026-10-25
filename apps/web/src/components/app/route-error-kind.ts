import { ORPCError } from "@orpc/client";

/**
 * How a page's failed read is shown:
 * - `missing`: an unknown or malformed id or slug — "Not found", nothing to retry.
 * - `forbidden`: the person may not see this — "Not allowed", nothing to retry.
 * - `stale`: the tab is out of date (the workspace it shows changed) — reload it.
 * - `unexpected`: anything else — a retry usually fixes it.
 */
export type RouteErrorKind = "forbidden" | "missing" | "stale" | "unexpected";

const KINDS: ReadonlyMap<string, RouteErrorKind> = new Map([
  ["BAD_REQUEST", "missing"],
  ["CONFLICT", "stale"],
  ["FORBIDDEN", "forbidden"],
  ["NOT_FOUND", "missing"],
]);

export const routeErrorKind = (error: Error): RouteErrorKind =>
  error instanceof ORPCError ? (KINDS.get(error.code) ?? "unexpected") : "unexpected";
