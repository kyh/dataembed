// Read from the query the provider signed; one whose signature doesn't verify, or that expired,
// shows nothing, and the person starts again from the app.
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { Scope } from "@repo/contract/access";
import { SCOPES } from "@repo/contract/access";
import type { AppIdentity } from "@repo/contract/oauth/connected-apps-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { db } from "@repo/db/drizzle-client";

import type { Session } from "../auth/auth";
import { getAuth } from "../auth/auth";
import { appIdentity } from "./oauth-auth";
import { grantWorkspace, requestedWorkspaceOf } from "./workspace-pick";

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

type ConsentRequest =
  | (AuthorizationRequest & {
      ok: true;
      workspace: { id: string; name: string; role: MemberRole };
    })
  /** `expired`: start again from the app. `no-workspace`: none of theirs is named (or left). */
  | { ok: false; reason: "expired" | "no-workspace" };

export const readConsentRequest = async (
  session: Session,
  query: string,
): Promise<ConsentRequest> => {
  const request = await readAuthorizationRequest(query);
  if (!request) {
    return { ok: false, reason: "expired" };
  }
  const workspace = await grantWorkspace(session.user.id, requestedWorkspaceOf(query));
  const organization = workspace
    ? await db.query.organization.findFirst({
        columns: { id: true, name: true },
        where: { id: workspace.organizationId },
      })
    : undefined;
  if (!workspace || !organization) {
    return { ok: false, reason: "no-workspace" };
  }
  return { ...request, ok: true, workspace: { ...organization, role: workspace.role } };
};
