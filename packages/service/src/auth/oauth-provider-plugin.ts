import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { oauthProvider, verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { highestScope } from "@repo/contract/access";
import { db } from "@repo/db/drizzle-client";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { z } from "zod";

import { revokeKeysBeyondGrants } from "../api-key/api-keys.ts";
import {
  hashOAuthToken,
  MCP_RESOURCE,
  OAUTH_SCOPES,
  OAUTH_TOKEN_PREFIX,
} from "../connected-app/connected-app-auth.ts";
import { pickOf, pickOfCurrentRequest, pickRefusal } from "../connected-app/workspace-pick.ts";
import { grantRefusal } from "../workspace/procedure-access.ts";
import { oauthProviderSchema } from "./auth-schema.ts";

const OAUTH_PAGES = {
  consent: "/oauth/consent",
  login: "/auth/login",
  workspace: "/oauth/workspace",
} as const;

type OAuthProviderEndpoints = ReturnType<typeof oauthProvider>["endpoints"];

type OAuthProviderPath = OAuthProviderEndpoints[keyof OAuthProviderEndpoints]["path"];

const OAUTH_PROVIDER_PATHS = {
  "/.well-known/oauth-authorization-server": "served",
  "/.well-known/openid-configuration": "server-only",
  "/admin/oauth2/create-client": "server-only",
  "/admin/oauth2/resources": "server-only",
  "/admin/oauth2/resources/:identifier": "server-only",
  "/admin/oauth2/resources/:identifier/clients/:client_id": "server-only",
  "/admin/oauth2/update-client": "server-only",
  "/oauth2/authorize": "served",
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

const consentRefusal = async (personId: string, query: string, scope: string | undefined) => {
  const allowed = highestScope(scope?.split(" ") ?? []);

  if (allowed === null) {
    return "The consent must name the scope the person allowed.";
  }

  const pick = await pickOf(personId, query);

  return pick.kind === "picked"
    ? grantRefusal(pick.workspace.role, allowed, "allow")
    : pickRefusal(pick);
};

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
            return;
          }

          const query = body.data.oauth_query;
          const session = await getSessionFromCtx(ctx);

          if (
            !session ||
            query === undefined ||
            query === "" ||
            !(await verifyOAuthQueryParams(query, ctx.context.secret))
          ) {
            return;
          }

          const refusal = await consentRefusal(session.user.id, query, body.data.scope);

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
      grantTypes: ["authorization_code", "refresh_token"],
      loginPage: OAUTH_PAGES.login,
      postLogin: {
        consentReferenceId: async ({ user }) => {
          const pick = await pickOfCurrentRequest(user.id);

          if (pick.kind !== "picked") {
            throw new APIError("BAD_REQUEST", {
              error: "invalid_request",
              error_description: pickRefusal(pick),
            });
          }

          return pick.workspace.id;
        },
        page: OAUTH_PAGES.workspace,
        shouldRedirect: async ({ user }) => {
          const pick = await pickOfCurrentRequest(user.id);

          return pick.kind !== "picked";
        },
      },
      prefix: { opaqueAccessToken: OAUTH_TOKEN_PREFIX },
      rateLimit: {
        register: { max: 10, window: 3600 },
        token: { max: 60, window: 60 },
      },
      refreshTokenExpiresIn: 30 * DAY_SECONDS,
      resources: [MCP_RESOURCE],
      schema: oauthProviderSchema,
      scopes: [...OAUTH_SCOPES],
      storeTokens: { hash: (token) => hashOAuthToken(token) },
    }),
    cimd({ fetchClientMetadataResource }),
    consentGuard,
  ] as const;
