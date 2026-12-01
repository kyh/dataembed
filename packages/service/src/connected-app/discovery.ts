import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { oauthProviderResourceClient } from "@better-auth/oauth-provider/resource-client";

import { APP_URL } from "../auth/app-url.ts";
import { getAuth } from "../auth/auth.ts";
import { MCP_RESOURCE, OAUTH_ISSUER, OAUTH_SCOPES } from "./connected-app-auth.ts";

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

export const authorizationServerMetadataResponse = async (request: Request) =>
  await oauthProviderAuthServerMetadata(getAuth(), { headers: DISCOVERY_HEADERS })(request);
