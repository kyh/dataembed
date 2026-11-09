// OAuth 2.1 for MCP clients. A grant is for one workspace, picked per authorization and named in
// the request itself (`oauth/workspace-pick.ts`). The provider's consent and client endpoints are
// disabled: `connectedApps.*` lists and revokes, and nothing widens a grant past the consent page.
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { oauthProvider, verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { db } from "@repo/db/drizzle-client";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { z } from "zod";

import { revokeKeysBeyondGrants } from "../api-keys/api-keys";
import { consentRefusal } from "../oauth/consent-guard";
import {
  hashOAuthToken,
  MCP_RESOURCE,
  OAUTH_SCOPES,
  OAUTH_TOKEN_PREFIX,
} from "../oauth/oauth-auth";
import {
  grantWorkspace,
  needsWorkspacePick,
  requestedWorkspace,
  requestedWorkspaceOf,
} from "../oauth/workspace-pick";

const OAUTH_PAGES = {
  consent: "/oauth/consent",
  login: "/auth/login",
  workspace: "/oauth/workspace",
} as const;

type OAuthProviderEndpoints = ReturnType<typeof oauthProvider>["endpoints"];
type OAuthProviderPath = OAuthProviderEndpoints[keyof OAuthProviderEndpoints]["path"];

// Each endpoint is served, server-only (`auth.api` calls it) or disabled (404). Keyed by the
// provider's types, so an upgrade that adds, renames or drops one fails typecheck until classified.
// `end-session` is off: `openid` isn't offered, and its confirmation would set an unlisted cookie.
const OAUTH_PROVIDER_PATHS = {
  // The endpoint is server-only (the path-inserted discovery route calls it), but the provider's
  // request hook answers this path with the same metadata: the issuer's path-appended form.
  "/.well-known/oauth-authorization-server": "served",
  // The request hook answers it only with the `openid` scope, which isn't offered.
  "/.well-known/openid-configuration": "server-only",
  "/admin/oauth2/create-client": "server-only",
  "/admin/oauth2/resources": "server-only",
  "/admin/oauth2/resources/:identifier": "server-only",
  "/admin/oauth2/resources/:identifier/clients/:client_id": "server-only",
  "/admin/oauth2/update-client": "server-only",
  "/oauth2/authorize": "served",
  // Authenticated by the client's own assertion, not a session.
  "/oauth2/client/rotate-keys": "served",
  "/oauth2/client/rotate-secret": "disabled",
  "/oauth2/consent": "served",
  "/oauth2/continue": "served",
  "/oauth2/create-client": "disabled",
  "/oauth2/delete-client": "disabled",
  "/oauth2/delete-consent": "disabled",
  "/oauth2/end-session": "disabled",
  "/oauth2/end-session/confirm": "disabled",
  "/oauth2/get-client": "disabled",
  "/oauth2/get-clients": "disabled",
  "/oauth2/get-consent": "disabled",
  "/oauth2/get-consents": "disabled",
  "/oauth2/introspect": "served",
  "/oauth2/public-client": "served",
  "/oauth2/public-client-prelogin": "served",
  "/oauth2/register": "served",
  "/oauth2/revoke": "served",
  "/oauth2/token": "served",
  "/oauth2/update-client": "disabled",
  "/oauth2/update-consent": "disabled",
  "/oauth2/userinfo": "served",
} satisfies Record<OAuthProviderPath, "disabled" | "served" | "server-only">;

export const DISABLED_OAUTH_PATHS = Object.entries(OAUTH_PROVIDER_PATHS).flatMap(([path, use]) =>
  use === "disabled" ? [path] : [],
);

const DAY_SECONDS = 86_400;

const consentBodySchema = z.object({
  accept: z.boolean(),
  oauth_query: z.string().optional(),
  scope: z.string().optional(),
});

// After the consent step, revokes keys made through the person's grants whose scope is now above
// the grant: a consent may narrow one.
const consentGuard = {
  hooks: {
    after: [
      {
        handler: createAuthMiddleware(async (ctx) => {
          const session = await getSessionFromCtx(ctx);
          if (session) {
            await revokeKeysBeyondGrants(db, session.user.id);
          }
        }),
        matcher: (ctx) => ctx.path === "/oauth2/consent",
      },
    ],
    before: [
      {
        handler: createAuthMiddleware(async (ctx) => {
          const body = consentBodySchema.safeParse(ctx.body);
          if (!body.success || !body.data.accept) {
            // The endpoint refuses a malformed body, and storing nothing needs no check.
            return;
          }
          const query = body.data.oauth_query;
          const session = await getSessionFromCtx(ctx);
          if (!session || !query || !(await verifyOAuthQueryParams(query, ctx.context.secret))) {
            // The endpoint's own checks answer it: no session, or no query it can verify.
            return;
          }
          const refusal = await consentRefusal({
            personId: session.user.id,
            requestedWorkspace: requestedWorkspaceOf(query),
            scope: body.data.scope,
          });
          if (refusal !== null) {
            throw new APIError("FORBIDDEN", { error: "access_denied", error_description: refusal });
          }
        }),
        matcher: (ctx) => ctx.path === "/oauth2/consent",
      },
    ],
  },
  id: "dataembed-oauth-consent",
} satisfies BetterAuthPlugin;

// Made per auth instance: the provider keeps the extensions registered with it, and a dev server
// re-evaluating `auth.ts` alone would otherwise register cimd twice.
export const oauthPlugins = () =>
  [
    oauthProvider({
      accessTokenExpiresIn: 3600,
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultApplicationType: "infer",
      clientRegistrationDefaultResources: [MCP_RESOURCE],
      clientRegistrationRequirePKCE: true,
      consentPage: OAUTH_PAGES.consent,
      disableJwtPlugin: true,
      // People connect apps; no token is issued without one (no client credentials grant).
      grantTypes: ["authorization_code", "refresh_token"],
      loginPage: OAUTH_PAGES.login,
      // The workspace rides in the authorization request (`oauth/workspace-pick.ts`): each step
      // reads it from the request's query.
      postLogin: {
        consentReferenceId: async ({ user }) => {
          const workspace = await grantWorkspace(user.id, await requestedWorkspace());
          if (workspace === null) {
            throw new APIError("BAD_REQUEST", {
              error: "invalid_request",
              error_description: "Pick the workspace to connect the app to first.",
            });
          }
          return workspace.organizationId;
        },
        page: OAUTH_PAGES.workspace,
        shouldRedirect: async ({ user }) => needsWorkspacePick(user.id, await requestedWorkspace()),
      },
      prefix: { opaqueAccessToken: OAUTH_TOKEN_PREFIX },
      rateLimit: {
        // Also better-auth's longest window, below which it prunes `rate_limit`, where our own
        // hourly counters live (rate-limit.ts): shorter, and they would reset early.
        register: { max: 10, window: 3600 },
        token: { max: 60, window: 60 },
      },
      refreshTokenExpiresIn: 30 * DAY_SECONDS,
      resources: [MCP_RESOURCE],
      scopes: [...OAUTH_SCOPES],
      storeTokens: { hash: (token) => hashOAuthToken(token) },
    }),
    cimd({ fetchClientMetadataResource }),
    consentGuard,
  ] as const;
