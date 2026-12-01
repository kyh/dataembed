import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { SCOPES } from "@repo/contract/access";
import { db } from "@repo/db/drizzle-client";

import { getAuth } from "../auth/auth.ts";
import { appIdentity } from "./connected-app-auth.ts";

const redirectTarget = (redirectUri: string) => {
  if (!URL.canParse(redirectUri)) {
    return redirectUri;
  }

  const url = new URL(redirectUri);

  if (url.protocol === "http:" || url.protocol === "https:") {
    return url.host;
  }

  return url.host ? `${url.protocol}//${url.host}` : url.protocol;
};

export const readAuthorizationRequest = async (query: string) => {
  const { secret } = await getAuth().$context;

  if (!(await verifyOAuthQueryParams(query, secret))) {
    return null;
  }

  const params = new URLSearchParams(query);
  const clientId = params.get("client_id");
  const redirectUri = params.get("redirect_uri");

  if (clientId === null || clientId === "" || redirectUri === null || redirectUri === "") {
    return null;
  }

  const client = await db.query.oauthClients.findFirst({
    columns: { clientDiscoveryId: true, clientId: true, disabled: true, name: true },
    where: { clientId },
  });

  if (!client || client.disabled === true) {
    return null;
  }

  const requested = new Set((params.get("scope") ?? "").split(" "));

  return {
    app: appIdentity(client),
    offlineAccess: requested.has("offline_access"),
    redirectTo: redirectTarget(redirectUri),
    scopes: SCOPES.filter((scope) => requested.has(scope)),
  };
};
