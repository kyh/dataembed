/**
 * OAuth 2.1 for MCP clients (Claude, ChatGPT, Claude Code, Cursor, VS Code): the provider that
 * issues the tokens `/api/mcp` accepts (`oauth/oauth-auth.ts`), configured for this app.
 *
 * - Clients register themselves (RFC 7591, PKCE required; loopback and custom-scheme callbacks
 *   are native apps) or identify with a client id metadata document (`@better-auth/cimd`, which
 *   verifies the app's domain).
 * - Tokens are opaque and hashed: access tokens (`deo_…`) last an hour, refresh tokens 30 days
 *   and rotate. Their audience is the MCP server only. A client that proves a key at the token
 *   endpoint (DPoP, RFC 9449) gets tokens bound to it, which the MCP server takes only with a
 *   proof of that key (`mcp/server.ts`).
 * - The resource's row (`oauth_resource`) is seeded when the auth instance is made, on its first
 *   request (`getAuth`), never at build time.
 * - A grant is for one workspace, picked per authorization (`oauth/workspace-pick.ts`), never the
 *   browser's active one. The consent page offers scopes only up to the person's role there, and
 *   `consentGuard` refuses a consent that grants more, names no scopes, or is for another
 *   workspace than the page showed (`oauth/consent-guard.ts`).
 * - The provider's own consent and client management endpoints are disabled: connected apps are
 *   listed and revoked through `connectedApps.*`, and nothing widens a grant past the consent page.
 *   A consent that narrows a grant revokes the keys made through it that hold more.
 */
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { oauthProvider } from "@better-auth/oauth-provider";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-schema";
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
  clearOAuthWorkspacePick,
  grantWorkspace,
  needsWorkspacePick,
  oauthWorkspacePickOf,
} from "../oauth/workspace-pick";

/** The pages of the flow: sign-in, the workspace picker and the consent page. */
const OAUTH_PAGES = {
  consent: "/oauth/consent",
  login: "/auth/login",
  workspace: "/oauth/workspace",
} as const;

/**
 * The provider's endpoints that are disabled (they answer 404): reading, changing and deleting
 * consents and clients with a session. `connectedApps` lists and revokes grants; `update-consent`
 * would widen a grant past the consent page's checks.
 */
export const DISABLED_OAUTH_PATHS = [
  "/oauth2/get-consent",
  "/oauth2/get-consents",
  "/oauth2/update-consent",
  "/oauth2/delete-consent",
  "/oauth2/create-client",
  "/oauth2/get-client",
  "/oauth2/get-clients",
  "/oauth2/update-client",
  "/oauth2/delete-client",
  "/oauth2/client/rotate-secret",
];

const DAY_SECONDS = 86_400;

const personSchema = z.object({ id: z.string().min(1), name: z.string() });

const consentBodySchema = z.object({ accept: z.boolean(), scope: z.string().optional() });
/** What the consent and continue endpoints answer a page with: where the browser goes next. */
const redirectSchema = z.object({ redirect: z.literal(true), url: z.string() });

/**
 * Guards the consent step (`consentRefusal`); after it, revokes the keys made through the person's
 * grants that hold a scope their grant no longer has (a consent may narrow one). Once an
 * authorization leaves for the app (its code or its error), it forgets the session's workspace
 * pick. A redirect to one of the flow's own pages is relative; the app's redirect URI never is.
 */
const consentGuard = {
  hooks: {
    after: [
      {
        handler: createAuthMiddleware(async (ctx) => {
          const session = await getSessionFromCtx(ctx);
          if (!session) {
            return;
          }
          if (ctx.path === "/oauth2/consent") {
            await revokeKeysBeyondGrants(db, session.user.id);
          }
          const answered = redirectSchema.safeParse(ctx.context.returned);
          if (answered.success && !answered.data.url.startsWith("/")) {
            await clearOAuthWorkspacePick(session.session.id);
          }
        }),
        matcher: (ctx) => ctx.path === "/oauth2/consent" || ctx.path === "/oauth2/continue",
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
          const session = await getSessionFromCtx(ctx);
          if (!session) {
            // The endpoint's own session check answers it.
            return;
          }
          const refusal = await consentRefusal({
            person: session.user,
            pickedWorkspaceId: oauthWorkspacePickOf(session.session),
            postedWorkspaceId: ctx.headers?.get(WORKSPACE_HEADER) ?? null,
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

/**
 * The OAuth provider with client id metadata documents, and the consent guard: made for each auth
 * instance, since the provider keeps the extensions registered with it (a dev server that
 * re-evaluates `auth.ts` alone would otherwise register cimd twice).
 */
export const oauthPlugins = () =>
  [
    oauthProvider({
      accessTokenExpiresIn: 3600,
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultApplicationType: "infer",
      clientRegistrationDefaultResources: [MCP_RESOURCE],
      clientRegistrationDefaultScopes: [...OAUTH_SCOPES],
      clientRegistrationRequirePKCE: true,
      consentPage: OAUTH_PAGES.consent,
      disableJwtPlugin: true,
      // People connect apps; no token is issued without one (no client credentials grant).
      grantTypes: ["authorization_code", "refresh_token"],
      loginPage: OAUTH_PAGES.login,
      postLogin: {
        consentReferenceId: async ({ session, user }) => {
          const workspace = await grantWorkspace(
            personSchema.parse(user),
            oauthWorkspacePickOf(session),
          );
          if (workspace === null) {
            throw new APIError("BAD_REQUEST", {
              error: "invalid_request",
              error_description: "Pick the workspace to connect the app to first.",
            });
          }
          return workspace.organizationId;
        },
        page: OAUTH_PAGES.workspace,
        shouldRedirect: ({ isContinuation, session, user }) =>
          needsWorkspacePick(
            personSchema.parse(user),
            oauthWorkspacePickOf(session),
            isContinuation,
          ),
      },
      prefix: { opaqueAccessToken: OAUTH_TOKEN_PREFIX },
      rateLimit: {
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
