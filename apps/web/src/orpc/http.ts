import { orpcErrorResponse } from "@repo/service/error-status";
import { ORPCError } from "@orpc/server";
import {
  ResponseHeadersHandlerPlugin,
  SignalSyncHandlerPlugin,
  TimeoutHandlerPlugin,
} from "@orpc/server/plugins";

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

export const crossOriginBlocked = () =>
  orpcErrorResponse("FORBIDDEN", "Cross-origin request blocked.");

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

/**
 * Ends a stream (`agent.threadEvents`) `streamMs` after it starts, before its route's
 * `maxDuration` cuts it off. It ends as a dropped connection does, so the caller reconnects where it
 * left off; the stream also stops once its caller is gone. A procedure sets a response header
 * (a link's unlock cookie) through `context.resHeaders`.
 */
export const handlerPlugins = (streamMs: number) => [
  new TimeoutHandlerPlugin({ streamingTimeout: streamMs, timeout: null }),
  new SignalSyncHandlerPlugin(),
  new ResponseHeadersHandlerPlugin(),
];
