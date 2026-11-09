// A token acts with its grantor's role now and the highest of its scopes the grant still holds, so
// narrowing or revoking a grant reaches live tokens at once.
import { createHash } from "node:crypto";

import type { Scope } from "@repo/contract/access";
import { highestScope, SCOPES } from "@repo/contract/access";
import type { AppIdentity } from "@repo/contract/oauth/connected-apps-schema";
import { displayName, hasVisibleText } from "@repo/contract/workspace/display-name";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import {
  member,
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  user,
} from "@repo/db/drizzle-schema-auth";
import { getConfirmationJkt } from "better-auth/oauth2";

import { APP_URL } from "../auth/app-url";
import { isBanActive } from "../workspace/membership";
import { strongestRole } from "../workspace/workspace-context";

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
}): AppIdentity => {
  const verifiedDomain =
    client.clientDiscoveryId === CIMD_DISCOVERY && URL.canParse(client.clientId)
      ? new URL(client.clientId).host
      : null;
  const claimed = displayName(client.name ?? "", APP_NAME_MAX_LENGTH);
  return {
    name: hasVisibleText(claimed) ? claimed : (verifiedDomain ?? "Unnamed app"),
    verifiedDomain,
  };
};

export const grantActorName = (app: AppIdentity, personName: string) =>
  `${app.name}${app.verifiedDomain === null ? " (unverified)" : ""} via ${personName}`;

export interface OAuthPrincipal {
  consentId: string;
  name: string;
  organizationId: string;
  role: MemberRole;
  scope: Scope;
  userId: string;
}

type OAuthAuthResult =
  | {
      /** RFC 9449 `cnf.jkt`; null for a bearer token. */
      dpopKey: string | null;
      grant: OAuthPrincipal;
      ok: true;
    }
  | { message: string; ok: false };

/** `consent` is null when a token's grant is gone (revoked). */
const grantColumns = {
  banExpires: user.banExpires,
  banned: user.banned,
  clientDisabled: oauthClient.disabled,
  clientDiscoveryId: oauthClient.clientDiscoveryId,
  clientId: oauthClient.clientId,
  clientName: oauthClient.name,
  consent: {
    id: oauthConsent.id,
    organizationId: oauthConsent.referenceId,
    scopes: oauthConsent.scopes,
    userId: oauthConsent.userId,
  },
  memberRole: member.role,
  personName: user.name,
};

const grantorMembership = and(
  eq(member.organizationId, oauthConsent.referenceId),
  eq(member.userId, oauthConsent.userId),
);

const findToken = async (stored: string) => {
  const [row] = await db
    .select({
      ...grantColumns,
      token: {
        confirmation: oauthAccessToken.confirmation,
        expiresAt: oauthAccessToken.expiresAt,
        resources: oauthAccessToken.resources,
        revoked: oauthAccessToken.revoked,
        scopes: oauthAccessToken.scopes,
      },
    })
    .from(oauthAccessToken)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthAccessToken.clientId))
    .leftJoin(
      oauthConsent,
      and(
        eq(oauthConsent.clientId, oauthAccessToken.clientId),
        eq(oauthConsent.userId, oauthAccessToken.userId),
        eq(oauthConsent.referenceId, oauthAccessToken.referenceId),
      ),
    )
    .leftJoin(member, grantorMembership)
    .leftJoin(user, eq(user.id, oauthConsent.userId))
    .where(eq(oauthAccessToken.token, stored))
    .limit(1);
  return row;
};

type GrantRow = Omit<NonNullable<Awaited<ReturnType<typeof findToken>>>, "token">;

type GrantStanding =
  | {
      consentId: string;
      name: string;
      ok: true;
      organizationId: string;
      role: MemberRole;
      scopes: readonly string[];
      userId: string;
    }
  | { message: string; ok: false };

const refuse = (message: string): GrantStanding => ({ message, ok: false });

const standingOf = (row: GrantRow | undefined, now: Date): GrantStanding => {
  const consent = row?.consent;
  if (!row || !consent?.organizationId || !consent.userId) {
    return refuse("This app's connection was revoked. Connect it again.");
  }
  if (row.clientDisabled === true) {
    return refuse("This app has been disabled.");
  }
  if (row.memberRole === null || row.personName === null) {
    return refuse("The person who connected this app is no longer a member of the workspace.");
  }
  if (isBanActive({ banExpires: row.banExpires, banned: row.banned }, now)) {
    return refuse("The person who connected this app is suspended.");
  }
  const app = appIdentity({
    clientDiscoveryId: row.clientDiscoveryId,
    clientId: row.clientId,
    name: row.clientName,
  });
  return {
    consentId: consent.id,
    name: grantActorName(app, row.personName),
    ok: true,
    organizationId: consent.organizationId,
    role: strongestRole(row.memberRole),
    scopes: consent.scopes,
    userId: consent.userId,
  };
};

/** Never throws for a bad token; the result says why it failed. */
export const authenticateOAuthToken = async (token: string): Promise<OAuthAuthResult> => {
  const found = await findToken(hashOAuthToken(token.slice(OAUTH_TOKEN_PREFIX.length)));
  if (!found) {
    return { message: "Invalid access token.", ok: false };
  }
  const now = new Date();
  const presented = found.token;
  if (presented.revoked !== null || !presented.expiresAt || presented.expiresAt <= now) {
    return { message: "This access token has expired or was revoked.", ok: false };
  }
  if (!presented.resources?.includes(MCP_RESOURCE)) {
    return { message: "This access token isn't for this MCP server.", ok: false };
  }
  const grant = standingOf(found, now);
  if (!grant.ok) {
    return grant;
  }
  const scope = highestScope(presented.scopes.filter((granted) => grant.scopes.includes(granted)));
  if (scope === null) {
    return {
      message: "This app's connection has no scope it can act with. Connect it again.",
      ok: false,
    };
  }
  return {
    dpopKey: getConfirmationJkt(presented.confirmation) ?? null,
    grant: {
      consentId: grant.consentId,
      name: grant.name,
      organizationId: grant.organizationId,
      role: grant.role,
      scope,
      userId: grant.userId,
    },
    ok: true,
  };
};

const findGrant = async (consentId: string) => {
  const [row] = await db
    .select(grantColumns)
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .leftJoin(member, grantorMembership)
    .leftJoin(user, eq(user.id, oauthConsent.userId))
    .where(eq(oauthConsent.id, consentId))
    .limit(1);
  return row;
};

/** For a call an app made earlier that runs later (approved), with no token at hand. */
export const oauthPrincipalByConsent = async (
  consentId: string,
  organizationId: string,
): Promise<{ grant: OAuthPrincipal; ok: true } | { message: string; ok: false }> => {
  const grant = standingOf(await findGrant(consentId), new Date());
  if (!grant.ok) {
    return grant;
  }
  const scope = highestScope(grant.scopes);
  if (grant.organizationId !== organizationId || scope === null) {
    return { message: "This app's connection was revoked. Connect it again.", ok: false };
  }
  return {
    grant: {
      consentId: grant.consentId,
      name: grant.name,
      organizationId: grant.organizationId,
      role: grant.role,
      scope,
      userId: grant.userId,
    },
    ok: true,
  };
};
