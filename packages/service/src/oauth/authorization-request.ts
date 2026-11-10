// Read from the query the provider signed; one whose signature doesn't verify, or that expired,
// shows nothing, and the person starts again from the app.
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { Scope } from "@repo/contract/access";
import { SCOPES } from "@repo/contract/access";
import type { AppIdentity } from "@repo/contract/oauth/connected-apps-schema";
import { db } from "@repo/db/drizzle-client";

import { getAuth } from "../auth/auth";
import { appIdentity } from "./oauth-auth";

interface AuthorizationRequest {
  app: AppIdentity;
  offlineAccess: boolean;
  /** As a person can check it: a web redirect's host, or a native app's scheme (and host). */
  redirectTo: string;
  scopes: Scope[];
}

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

export const readAuthorizationRequest = async (
  query: string,
): Promise<AuthorizationRequest | null> => {
  const { secret } = await getAuth().$context;
  if (!(await verifyOAuthQueryParams(query, secret))) {
    return null;
  }
  const params = new URLSearchParams(query);
  const clientId = params.get("client_id");
  const redirectUri = params.get("redirect_uri");
  if (!clientId || !redirectUri) {
    return null;
  }
  const client = await db.query.oauthClient.findFirst({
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
