import type { NextRequest } from "next/server";
import { appRouter, createORPCContext } from "@repo/service";
import { ERROR_STATUS_MAP } from "@repo/service/error-status";
import { bearerToken } from "@repo/service/api-keys/api-key-auth";
import { onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";

import { crossOriginBlocked, isCrossOrigin, jsonError, reportUnexpectedError } from "@/orpc/http";

// No CORS headers, and none belong here: the web app is the only client and it
// reaches this route same-origin with its session cookie. Credentialed CORS headers would hand a
// cross-origin page authenticated access. GET, the one method a cookie-bearing
// navigation can reach, is refused by the handler's default `allowMethods`. A bearer credential
// is refused: API keys work on `/api/v1` and `/api/mcp`, where each is held to its request limit.
const handler = new RPCHandler(appRouter, {
  clientInterceptors: [onError(reportUnexpectedError)],
  errorStatusMap: ERROR_STATUS_MAP,
});

const WEB_APP_ONLY =
  "This endpoint serves the web app's session only. With an API key, call /api/v1 (OpenAPI) or /api/mcp.";

const handleRequest = async (req: NextRequest) => {
  if (isCrossOrigin(req)) {
    return crossOriginBlocked();
  }
  if (bearerToken(req.headers) !== null) {
    return jsonError(401, "UNAUTHORIZED", WEB_APP_ONLY);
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
