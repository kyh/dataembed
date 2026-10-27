import { COMMON_ERROR_STATUS_MAP } from "@orpc/client";
import { RECORD_WRITE_ERROR_STATUS } from "@repo/contract/record/record-schema";
import { ORPCError } from "@orpc/server";

/**
 * HTTP status of each error code, for the handlers and the OpenAPI document: oRPC's common codes,
 * and the contract's own (`OUTCOME_UNKNOWN` is a 502: the database's answer was lost).
 */
export const ERROR_STATUS_MAP = {
  ...COMMON_ERROR_STATUS_MAP,
  ...RECORD_WRITE_ERROR_STATUS,
} satisfies Record<string, number>;

/**
 * The session cookie's `SameSite=Lax` only covers half of this. `SameSite` keys
 * on *site*, not origin, so a sibling subdomain of the deploy's registrable
 * domain — or merely another port on the same host in development — is
 * same-site: the browser DOES attach the session cookie to a plain
 * `<form method=POST>` served from there, and the mutation runs authenticated
 * with no preflight to stop it. oRPC ships nothing for this, and CORS is not
 * CSRF protection — a form POST needs no preflight.
 *
 * Browsers set `Origin` on every POST and page script cannot forge it, so an
 * `Origin` that isn't ours is the signal. That also closes the cookie-less
 * public procedures (`search.createSession`), which any foreign page could
 * drive whether or not a session rode along.
 *
 * Absent `Origin` passes: that is a non-browser caller, which authenticates by
 * an explicit header rather than by an ambiently-attached cookie and so has
 * nothing to forge.
 *
 * Checked at the route boundary rather than in a handler plugin so it runs once
 * on the real request, not on client-authored sub-requests should batching ever
 * be added.
 */
export const isCrossOrigin = (request: Request) => {
  const origin = request.headers.get("origin");
  return origin !== null && origin !== new URL(request.url).origin;
};

/**
 * The error body oRPC itself sends, so a caller parses one shape whether the
 * refusal came from the route boundary or from a procedure.
 */
export const jsonError = (status: number, code: string, message: string) =>
  Response.json({ code, defined: false, message }, { status });

export const crossOriginBlocked = () =>
  jsonError(403, "FORBIDDEN", "Cross-origin request blocked.");

/**
 * An ORPCError is a procedure answering deliberately — rejected input, a
 * missing row, a caller without access, a run that already holds the lease.
 * Callers render those codes; everything else is a real fault. `undefined` is in the type
 * because oRPC types an interceptor's error over a generic error map, whose optional keys add it.
 */
export const reportUnexpectedError = (error: Error | undefined) => {
  if (error instanceof ORPCError) {
    return;
  }
  console.error(">>> oRPC Error", error);
};
