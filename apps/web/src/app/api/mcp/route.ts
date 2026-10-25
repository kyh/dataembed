/**
 * The MCP server for external agents (Streamable HTTP, stateless). Authentication is a workspace
 * API key (`Authorization: Bearer de_…`), never the session cookie, so there is no cross-site
 * request to guard against here.
 */
export {
  handleMcpRequest as DELETE,
  handleMcpRequest as GET,
  handleMcpRequest as POST,
} from "@repo/service/mcp/server";

/** run_action may wait up to a minute for a plugin action; leave room around it. */
export const maxDuration = 90;
