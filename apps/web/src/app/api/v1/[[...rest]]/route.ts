import type { NextRequest } from "next/server";
import { appRouter, createORPCContext } from "@repo/service";
import { ERROR_STATUS_MAP, orpcErrorResponse } from "@repo/service/error-status";
import { countCredentialRequest, RATE_LIMITS } from "@repo/service/rate-limit";
import { onError } from "@orpc/server";
import { OpenAPIHandler } from "@orpc/openapi/fetch";

import {
  crossOriginBlocked,
  isCrossOrigin,
  reportUnexpectedError,
  streamsEndAfter,
} from "@/orpc/http";
import { OPENAPI_PREFIX } from "@/orpc/openapi-spec";

// The same router and posture as `/api/orpc`, spoken as plain JSON for callers
// that aren't the web app: no CORS headers, the origin guard in front, and each API key held to
// its request limit.
const handler = new OpenAPIHandler(appRouter, {
  clientInterceptors: [onError(reportUnexpectedError)],
  errorStatusMap: ERROR_STATUS_MAP,
  plugins: streamsEndAfter(80_000),
});

const handleRequest = async (req: NextRequest) => {
  if (isCrossOrigin(req)) {
    return crossOriginBlocked();
  }

  const context = await createORPCContext({ headers: req.headers });
  if (
    context.principal.kind === "api_key" &&
    !(await countCredentialRequest(context.principal.key.id))
  ) {
    return orpcErrorResponse("TOO_MANY_REQUESTS", RATE_LIMITS.credential.message);
  }

  const { response } = await handler.handle(req, { context, prefix: OPENAPI_PREFIX });

  return (
    response ??
    orpcErrorResponse("NOT_FOUND", "No operation at this path. The spec is at /openapi.json.")
  );
};

export { handleRequest as GET, handleRequest as POST };

/**
 * A record write can run about 35 s at worst (its source transaction at the default statement
 * timeout, logging its activity, the read-back): leave room for it.
 */
export const maxDuration = 90;
