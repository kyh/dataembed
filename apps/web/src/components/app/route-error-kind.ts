import { ORPCError } from "@orpc/client";

/** Only `unexpected` offers a retry. */
type RouteErrorKind = "forbidden" | "missing" | "unexpected";

const KINDS: ReadonlyMap<string, RouteErrorKind> = new Map([
  ["BAD_REQUEST", "missing"],
  ["FORBIDDEN", "forbidden"],
  ["NOT_FOUND", "missing"],
]);

export const routeErrorKind = (error: Error): RouteErrorKind =>
  error instanceof ORPCError ? (KINDS.get(error.code) ?? "unexpected") : "unexpected";

/** What a malformed id or slug shows: the input validation details mean nothing to a person. */
export const MALFORMED_LINK_MESSAGE = "This page doesn't exist. Check the link and try again.";

/** The service's own message for an unknown id is already plain; a malformed one's isn't. */
export const missingMessage = (error: Error): string =>
  error instanceof ORPCError && error.code === "BAD_REQUEST"
    ? MALFORMED_LINK_MESSAGE
    : error.message;
