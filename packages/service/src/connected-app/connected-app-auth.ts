import { createHash } from "node:crypto";

import type { Scope } from "@repo/contract/access";
import { highestScope, lowerScope, SCOPES } from "@repo/contract/access";
import type { AppIdentity } from "@repo/contract/connected-app/connected-app-schema";
import type { MemberRole } from "@repo/contract/member/member-schema";
import { displayName, hasVisibleText } from "@repo/contract/workspace/display-name";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import {
  connectedApps,
  members,
  oauthAccessTokens,
  oauthClients,
  users,
} from "@repo/db/drizzle-schema-auth";
import { getConfirmationJkt } from "better-auth/oauth2";

import { APP_URL } from "../auth/app-url";
import { grantorStanding, standingColumns } from "../workspace/standing";

/** Every access token the provider issues starts with it (the prefix isn't stored). */
export const OAUTH_TOKEN_PREFIX = "deo_";

/** The protected resource the tokens are for: the MCP server (RFC 8707 audience). */
export const MCP_RESOURCE = `${APP_URL}/api/mcp`;

export const MCP_RESOURCE_METADATA_URL = `${APP_URL}/.well-known/oauth-protected-resource/api/mcp`;

/** A grant lists every level up to the one allowed; it acts with the highest. */
export const OAUTH_SCOPES: readonly string[] = [...SCOPES, "offline_access"];

export const OAUTH_ISSUER = `${APP_URL}/api/auth`;

const CIMD_DISCOVERY = "cimd";

const APP_NAME_MAX_LENGTH = 60;

/** As the provider stores its tokens and codes: base64url sha256. */
export const hashOAuthToken = (token: string) =>
  createHash("sha256").update(token).digest("base64url");

export const isOAuthToken = (token: string) => token.startsWith(OAUTH_TOKEN_PREFIX);

/** A metadata document's id is its URL, so the host vouches; a registered name is just a claim. */
export const appIdentity = (client: {
  clientDiscoveryId: string | null;
  clientId: string;
  name: string | null;
}) => {
  const verifiedDomain =
    client.clientDiscoveryId === CIMD_DISCOVERY && URL.canParse(client.clientId)
      ? new URL(client.clientId).host
      : null;

  const claimed = displayName(client.name ?? "", APP_NAME_MAX_LENGTH);

  return {
    name: hasVisibleText(claimed) ? claimed : (verifiedDomain ?? "Unnamed app"),
    verifiedDomain,
  } satisfies AppIdentity;
};

export const connectedAppActorName = (app: AppIdentity, personName: string) =>
  `${app.name}${app.verifiedDomain === null ? " (unverified)" : ""} via ${personName}`;

export interface ConnectedAppPrincipal {
  connectedAppId: string;
  name: string;
  workspaceId: string;
  role: MemberRole;
  scope: Scope;
  userId: string;
}

type OAuthAuthResult =
  | {
      dpopKey: string | null;
      grant: ConnectedAppPrincipal;
      ok: true;
    }
  | { message: string; ok: false };

const grantColumns = {
  clientDisabled: oauthClients.disabled,
  clientDiscoveryId: oauthClients.clientDiscoveryId,
  clientId: oauthClients.clientId,
  clientName: oauthClients.name,
  connectedApp: {
    id: connectedApps.id,
    scopes: connectedApps.scopes,
    userId: connectedApps.userId,
    workspaceId: connectedApps.workspaceId,
  },
  grantor: standingColumns,
};

const grantorMembership = and(
  eq(members.workspaceId, connectedApps.workspaceId),
  eq(members.userId, connectedApps.userId),
);

const findToken = async (stored: string) => {
  const [row] = await db
    .select({
      ...grantColumns,
      token: {
        confirmation: oauthAccessTokens.confirmation,
        expiresAt: oauthAccessTokens.expiresAt,
        resources: oauthAccessTokens.resources,
        revoked: oauthAccessTokens.revokedAt,
        scopes: oauthAccessTokens.scopes,
      },
    })
    .from(oauthAccessTokens)
    .innerJoin(oauthClients, eq(oauthClients.clientId, oauthAccessTokens.clientId))
    .leftJoin(
      connectedApps,
      and(
        eq(connectedApps.clientId, oauthAccessTokens.clientId),
        eq(connectedApps.userId, oauthAccessTokens.userId),
        eq(connectedApps.workspaceId, oauthAccessTokens.workspaceId),
      ),
    )
    .leftJoin(members, grantorMembership)
    .leftJoin(users, eq(users.id, connectedApps.userId))
    .where(eq(oauthAccessTokens.token, stored))
    .limit(1);

  return row;
};

type GrantRow = Omit<NonNullable<Awaited<ReturnType<typeof findToken>>>, "token">;

type GrantStanding =
  | { grant: Omit<ConnectedAppPrincipal, "scope">; ok: true; scopes: readonly string[] }
  | { message: string; ok: false };

const refuse = (message: string) => ({ message, ok: false }) satisfies GrantStanding;

export const CONNECTED_APP_REVOKED = "This connected app was revoked. Connect it again.";

const standingOf = (row: GrantRow | undefined) => {
  const connectedApp = row?.connectedApp;

  if (
    !row ||
    connectedApp === undefined ||
    connectedApp === null ||
    connectedApp.workspaceId === undefined ||
    connectedApp.workspaceId === null ||
    connectedApp.workspaceId === "" ||
    connectedApp.userId === null ||
    connectedApp.userId === ""
  ) {
    return refuse(CONNECTED_APP_REVOKED);
  }

  if (row.clientDisabled === true) {
    return refuse("This app has been disabled.");
  }

  const grantor = grantorStanding("connected_app", row.grantor);

  if (grantor.kind !== "member") {
    return refuse(grantor.message);
  }

  const app = appIdentity({
    clientDiscoveryId: row.clientDiscoveryId,
    clientId: row.clientId,
    name: row.clientName,
  });

  return {
    grant: {
      connectedAppId: connectedApp.id,
      name: connectedAppActorName(app, grantor.name),
      role: grantor.role,
      userId: grantor.userId,
      workspaceId: connectedApp.workspaceId,
    },
    ok: true,
    scopes: connectedApp.scopes,
  } satisfies GrantStanding;
};

/** Never throws for a bad token; the result says why it failed. */
export const authenticateOAuthToken = async (token: string) => {
  const found = await findToken(hashOAuthToken(token.slice(OAUTH_TOKEN_PREFIX.length)));

  if (!found) {
    return { message: "Invalid access token.", ok: false } satisfies OAuthAuthResult;
  }

  const now = new Date();
  const presented = found.token;

  if (presented.revoked !== null || !presented.expiresAt || presented.expiresAt <= now) {
    return {
      message: "This access token has expired or was revoked.",
      ok: false,
    } satisfies OAuthAuthResult;
  }

  if (presented.resources?.includes(MCP_RESOURCE) !== true) {
    return {
      message: "This access token isn't for this MCP server.",
      ok: false,
    } satisfies OAuthAuthResult;
  }

  const standing = standingOf(found);

  if (!standing.ok) {
    return standing;
  }

  const scope = highestScope(presented.scopes.filter((asked) => standing.scopes.includes(asked)));

  if (scope === null) {
    return {
      message: "This connected app has no scope it can act with. Connect it again.",
      ok: false,
    } satisfies OAuthAuthResult;
  }

  return {
    dpopKey: getConfirmationJkt(presented.confirmation) ?? null,
    grant: { ...standing.grant, scope },
    ok: true,
  } satisfies OAuthAuthResult;
};

const findGrant = async (connectedAppId: string) => {
  const [row] = await db
    .select(grantColumns)
    .from(connectedApps)
    .innerJoin(oauthClients, eq(oauthClients.clientId, connectedApps.clientId))
    .leftJoin(members, grantorMembership)
    .leftJoin(users, eq(users.id, connectedApps.userId))
    .where(eq(connectedApps.id, connectedAppId))
    .limit(1);

  return row;
};

/**
 * For a call an app made earlier that runs later (approved), with no token at hand: with no more
 * than `asked`, the scope it called with, though it may have been allowed more.
 */
export const connectedAppPrincipalById = async (
  connectedAppId: string,
  workspaceId: string,
  asked: Scope,
) => {
  const standing = standingOf(await findGrant(connectedAppId));

  if (!standing.ok) {
    return standing;
  }

  const scope = highestScope(standing.scopes);

  if (standing.grant.workspaceId !== workspaceId || scope === null) {
    return { message: CONNECTED_APP_REVOKED, ok: false } satisfies
      | { grant: ConnectedAppPrincipal; ok: true }
      | { message: string; ok: false };
  }

  return { grant: { ...standing.grant, scope: lowerScope(scope, asked) }, ok: true } satisfies
    | { grant: ConnectedAppPrincipal; ok: true }
    | { message: string; ok: false };
};
