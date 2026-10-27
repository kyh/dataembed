import type { NextRequest } from "next/server";
import { appRouter, createORPCContext } from "@repo/service";
import { onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";

import {
  crossOriginBlocked,
  ERROR_STATUS_MAP,
  isCrossOrigin,
  jsonError,
  reportUnexpectedError,
} from "@/orpc/http";

// No CORS headers, and none belong here: the web app is the only client and it
// reaches this route same-origin. Credentialed CORS headers would hand a
// cross-origin page authenticated access. GET, the one method a cookie-bearing
// navigation can reach, is refused by the handler's default `allowMethods`.
const handler = new RPCHandler(appRouter, {
  clientInterceptors: [onError(reportUnexpectedError)],
  errorStatusMap: ERROR_STATUS_MAP,
});

const handleRequest = async (req: NextRequest) => {
  if (isCrossOrigin(req)) {
    return crossOriginBlocked();
  }

  const { response } = await handler.handle(req, {
    context: await createORPCContext({ headers: req.headers }),
    prefix: "/api/orpc",
  });

  return response ?? jsonError(404, "NOT_FOUND", "No procedure at this path.");
};

export { handleRequest as GET, handleRequest as POST };

/**
 * A record write can run about 40 s at worst (its source COMMIT resolved, its bookkeeping budget,
 * the read-back), and a sweep of pending bookkeeping runs after the response: leave room for both.
 */
export const maxDuration = 90;
