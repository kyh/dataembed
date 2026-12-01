import { handleMcpRequest } from "@repo/service/mcp/server";

import { crossOriginBlocked, isCrossOrigin } from "#/orpc/http.ts";

const handleRequest = async (request: Request) =>
  isCrossOrigin(request)
    ? await Promise.resolve(crossOriginBlocked())
    : await handleMcpRequest(request);

export { handleRequest as DELETE, handleRequest as GET, handleRequest as POST };

/** actions_run may run an action for up to 40 seconds; leave room around it. */
export const maxDuration = 90;
