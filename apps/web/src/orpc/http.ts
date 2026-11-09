import { ORPCError } from "@orpc/server";

/**
 * CSRF: `SameSite=Lax` keys on site, not origin, so a sibling subdomain (or another port in dev)
 * gets the session cookie on a plain form POST, which needs no preflight; oRPC and CORS don't stop
 * it. Browsers set an unforgeable `Origin` on every POST. Absent `Origin` is a non-browser caller
 * authenticating by header, with no ambient cookie to forge. Checked at the route, not in a handler
 * plugin, so it runs once on the real request even if batching is added.
 */
export const isCrossOrigin = (request: Request) => {
  const origin = request.headers.get("origin");
  return origin !== null && origin !== new URL(request.url).origin;
};

/** oRPC's own error body, so callers parse one shape whether the route or a procedure refused. */
export const jsonError = (status: number, code: string, message: string) =>
  Response.json({ code, defined: false, message }, { status });

export const crossOriginBlocked = () =>
  jsonError(403, "FORBIDDEN", "Cross-origin request blocked.");

/**
 * An ORPCError is a deliberate answer its caller renders; anything else is a real fault.
 * `undefined` because oRPC types an interceptor's error over an error map with optional keys.
 */
export const reportUnexpectedError = (error: Error | undefined) => {
  if (error instanceof ORPCError) {
    return;
  }
  console.error(">>> oRPC Error", error);
};
