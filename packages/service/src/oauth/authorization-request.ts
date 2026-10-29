/**
 * What the OAuth pages (`/oauth/workspace`, `/oauth/consent`) show about the authorization in
 * progress, read on the server from the query the provider signed when it sent the browser there:
 * the app (verified through its client id metadata document, or only its own claim), where it
 * receives the code, the scopes it asked for, and — for the consent page — the workspace the
 * grant is for (the one the query names: `workspace-pick.ts`), with the person's role there. A
 * query whose signature doesn't verify, or that expired, shows nothing: the person starts again
 * from the app.
 */
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { Scope } from "@repo/contract/access";
import { SCOPE_IDS } from "@repo/contract/access";
import type { AppIdentity } from "@repo/contract/oauth/connected-apps-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { db } from "@repo/db/drizzle-client";

import type { Session } from "../auth/auth";
import { getAuth } from "../auth/auth";
import { appIdentity } from "./oauth-auth";
import { grantWorkspace, requestedWorkspaceOf } from "./workspace-pick";

interface AuthorizationRequest {
  app: AppIdentity;
  /** Whether the app asked to stay connected (a refresh token, `offline_access`). */
  offlineAccess: boolean;
  /**
   * Where the app receives the code, as a person can check it: a web redirect's host, or a
   * native app's scheme (and host).
   */
  redirectTo: string;
  /** The workspace scopes the app asked for, in the contract's order. */
  scopes: Scope[];
}

/** A redirect URI as the consent page names it. */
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

/** The authorization a signed query is for, or null when it doesn't verify or its app is gone. */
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
    scopes: SCOPE_IDS.filter((scope) => requested.has(scope)),
  };
};

type ConsentRequest =
  | (AuthorizationRequest & {
      ok: true;
      /** The workspace the grant is for, and the person's role there. */
      workspace: { id: string; name: string; role: MemberRole };
    })
  /** `expired`: start again from the app. `no-workspace`: none of theirs is named (or left). */
  | { ok: false; reason: "expired" | "no-workspace" };

/** What the consent page shows the signed-in person for the signed `query`. */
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
