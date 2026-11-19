import { handleMcpRequest } from "@repo/service/mcp/server";

import { crossOriginBlocked, isCrossOrigin } from "@/orpc/http";

const handleRequest = (request: Request) =>
  isCrossOrigin(request) ? Promise.resolve(crossOriginBlocked()) : handleMcpRequest(request);

export { handleRequest as DELETE, handleRequest as GET, handleRequest as POST };

/** plugins_run_action may run an action for up to 40 seconds; leave room around it. */
export const maxDuration = 90;
