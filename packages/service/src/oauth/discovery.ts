// The provider serves the path-appended authorization server metadata under `/api/auth` itself;
// this serves the path-inserted form and the protected resource metadata.
import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { oauthProviderResourceClient } from "@better-auth/oauth-provider/resource-client";

import { APP_URL } from "../auth/app-url";
import { getAuth } from "../auth/auth";
import { MCP_RESOURCE, OAUTH_ISSUER, OAUTH_SCOPES } from "./oauth-auth";

/** Public and cacheable: every client reads them before it has a credential. */
const DISCOVERY_HEADERS = {
  "access-control-allow-origin": "*",
  "cache-control": "public, max-age=3600",
};

/** Browser MCP clients send the protocol version header, which needs a preflight. */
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

export const authorizationServerMetadataResponse = (request: Request) =>
  oauthProviderAuthServerMetadata(getAuth(), { headers: DISCOVERY_HEADERS })(request);
