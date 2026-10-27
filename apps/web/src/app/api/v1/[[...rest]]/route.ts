import type { NextRequest } from "next/server";
import { appRouter, createORPCContext } from "@repo/service";
import { onError } from "@orpc/server";
import { OpenAPIHandler } from "@orpc/openapi/fetch";

import {
  crossOriginBlocked,
  ERROR_STATUS_MAP,
  isCrossOrigin,
  jsonError,
  reportUnexpectedError,
} from "@/orpc/http";
import { OPENAPI_PREFIX } from "@/orpc/openapi-spec";

// The same router and posture as `/api/orpc`, spoken as plain JSON for callers
// that aren't the web app: no CORS headers, and the origin guard in front.
const handler = new OpenAPIHandler(appRouter, {
  clientInterceptors: [onError(reportUnexpectedError)],
  errorStatusMap: ERROR_STATUS_MAP,
});

const handleRequest = async (req: NextRequest) => {
  if (isCrossOrigin(req)) {
    return crossOriginBlocked();
  }

  const { response } = await handler.handle(req, {
    context: await createORPCContext({ headers: req.headers }),
    prefix: OPENAPI_PREFIX,
  });

  return (
    response ??
    jsonError(404, "NOT_FOUND", "No operation at this path. The spec is at /openapi.json.")
  );
};

export { handleRequest as GET, handleRequest as POST };

/**
 * A record write can run about 40 s at worst (its source COMMIT resolved, its bookkeeping budget,
 * the read-back), and a sweep of pending bookkeeping runs after the response: leave room for both.
 */
export const maxDuration = 90;
