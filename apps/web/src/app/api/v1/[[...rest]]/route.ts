import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { onError } from "@orpc/server";
import { appRouter, createORPCContext } from "@repo/service";
import { ERROR_STATUS_MAP, orpcErrorResponse } from "@repo/service/error-status";
import { countRateLimit, RATE_LIMITS } from "@repo/service/rate-limit";
import type { NextRequest } from "next/server";

import {
  crossOriginBlocked,
  handlerPlugins,
  isCrossOrigin,
  reportUnexpectedError,
} from "#/orpc/http.ts";
import { OPENAPI_PREFIX } from "#/orpc/openapi-spec.ts";

const handler = new OpenAPIHandler(appRouter, {
  clientInterceptors: [onError(reportUnexpectedError)],
  errorStatusMap: ERROR_STATUS_MAP,
  plugins: handlerPlugins(80_000),
});

const handleRequest = async (req: NextRequest) => {
  if (isCrossOrigin(req)) {
    return crossOriginBlocked();
  }

  const context = await createORPCContext({ headers: req.headers });

  if (
    context.principal.kind === "api_key" &&
    !(await countRateLimit(RATE_LIMITS.credential, { credential: context.principal.key.id }))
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
