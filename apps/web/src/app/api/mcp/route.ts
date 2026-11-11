/**
 * The MCP server for external agents (Streamable HTTP, stateless). Authentication is a workspace
 * API key (`Authorization: Bearer de_…`) or a connected app's OAuth access token
 * (`Authorization: Bearer deo_…`), never the session cookie. MCP clients don't send an
 * `Origin`; a browser always does, so a page on another origin is refused at this boundary (the
 * MCP spec asks servers to validate `Origin`), the same guard `/api/orpc` and `/api/v1` apply.
 */
import { handleMcpRequest } from "@repo/service/mcp/server";

import { crossOriginBlocked, isCrossOrigin } from "@/orpc/http";

const handleRequest = (request: Request) =>
  isCrossOrigin(request) ? Promise.resolve(crossOriginBlocked()) : handleMcpRequest(request);

export { handleRequest as DELETE, handleRequest as GET, handleRequest as POST };

/** plugins_run_action may run an action for up to 40 seconds; leave room around it. */
export const maxDuration = 90;
