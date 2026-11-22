/**
 * The MCP server's protected resource metadata (RFC 9728): where an MCP client learns which
 * authorization server to sign in with, and which scopes there are. Public; the root form and the
 * `/api/mcp` path form serve the same document.
 */
export {
  discoveryPreflightResponse as OPTIONS,
  protectedResourceMetadataResponse as GET,
} from "@repo/service/connected-app/discovery";
