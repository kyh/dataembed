/**
 * The OAuth discovery documents MCP clients start from, served by Next routes at the origin's
 * `/.well-known/…` paths:
 * - the MCP server's protected resource metadata (RFC 9728), which names the authorization server
 *   and the scopes, at `/.well-known/oauth-protected-resource` and its `/api/mcp` path form;
 * - the authorization server's metadata (RFC 8414) at the path-inserted
 *   `/.well-known/oauth-authorization-server/api/auth` (the provider serves the path-appended form
 *   under `/api/auth` itself).
 * Any origin may read them (they are public), cached for an hour.
 */
import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { oauthProviderResourceClient } from "@better-auth/oauth-provider/resource-client";

import { APP_URL } from "../auth/app-url";
import { getAuth } from "../auth/auth";
import { MCP_RESOURCE, OAUTH_ISSUER, OAUTH_SCOPES } from "./oauth-auth";

/** Public and cacheable: every client reads them before it has a credential. */
export const DISCOVERY_HEADERS = {
  "access-control-allow-origin": "*",
  "cache-control": "public, max-age=3600",
};

/**
 * The CORS preflight a browser-based MCP client sends before reading a document with its
 * protocol version header.
 */
export const discoveryPreflightResponse = () =>
  new Response(null, {
    headers: {
      "access-control-allow-headers": "mcp-protocol-version",
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-allow-origin": "*",
      "access-control-max-age": "3600",
    },
    status: 204,
  });

/** The MCP server's protected resource metadata, as a response. */
export const protectedResourceMetadataResponse = async () =>
  Response.json(
    await oauthProviderResourceClient(getAuth())
      .getActions()
      .getProtectedResourceMetadata({
        authorization_servers: [OAUTH_ISSUER],
        bearer_methods_supported: ["header"],
        resource: MCP_RESOURCE,
        resource_documentation: `${APP_URL}/docs/agents`,
        resource_name: "dataembed",
        scopes_supported: [...OAUTH_SCOPES],
      }),
    { headers: DISCOVERY_HEADERS },
  );

/** The authorization server's metadata, for the path-inserted well-known URL. */
export const authorizationServerMetadataResponse = (request: Request) =>
  oauthProviderAuthServerMetadata(getAuth(), { headers: DISCOVERY_HEADERS })(request);
