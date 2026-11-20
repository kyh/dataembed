import type { NextRequest } from "next/server";
import { appRouter, createORPCContext } from "@repo/service";
import { ERROR_STATUS_MAP, orpcErrorResponse } from "@repo/service/error-status";
import { bearerToken } from "@repo/service/api-keys/api-key-auth";
import { onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";

import {
  crossOriginBlocked,
  isCrossOrigin,
  reportUnexpectedError,
  streamsEndAfter,
} from "@/orpc/http";

const WEB_APP_ONLY =
  "This endpoint serves the web app's session only. With an API key, call /api/v1 (OpenAPI) or /api/mcp.";

/**
 * The web app's calls, at `/api/orpc` and, where a stream needs a longer `maxDuration`, at that
 * procedure's own path below it. No CORS headers: the web app reaches this same-origin with its
 * cookie, and credentialed CORS would hand a cross-origin page authenticated access. Its routes
 * export only POST, so GET, the one method a cookie-bearing navigation can reach, never gets here.
 * A bearer is refused: API keys work on `/api/v1` and `/api/mcp`, where each is held to its request limit.
 */
export const rpcRoute = ({ streamMs }: { streamMs: number }) => {
  const handler = new RPCHandler(appRouter, {
    clientInterceptors: [onError(reportUnexpectedError)],
    errorStatusMap: ERROR_STATUS_MAP,
    plugins: streamsEndAfter(streamMs),
  });

  return async (req: NextRequest) => {
    if (isCrossOrigin(req)) {
      return crossOriginBlocked();
    }

    if (bearerToken(req.headers) !== null) {
      return orpcErrorResponse("UNAUTHORIZED", WEB_APP_ONLY);
    }

    const { response } = await handler.handle(req, {
      context: await createORPCContext({ headers: req.headers }),
      prefix: "/api/orpc",
    });

    return response ?? orpcErrorResponse("NOT_FOUND", "No procedure at this path.");
  };
};
