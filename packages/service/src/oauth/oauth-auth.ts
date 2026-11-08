/**
 * Apps connected over OAuth as a credential, on `/api/mcp` only: `Authorization: Bearer deo_…`,
 * or `Authorization: DPoP deo_…` with a proof for a token bound to the app's key (RFC 9449; the
 * MCP server checks the proof, `mcp/server.ts`). The tokens are the OAuth provider's
 * (`auth/oauth.ts`): opaque, one hour each, stored as the sha256 of the token without its prefix
 * (`hashOAuthToken`, which the provider stores with too).
 *
 * A token acts for the person who granted it, in the workspace the grant is for (the consent's
 * `reference_id`), with that person's role now and the highest scope of the token that the grant
 * still holds: narrowing or revoking a grant reaches live tokens at once. It stops working when the
 * grant is revoked (`connected-apps.ts`), when the person leaves or is removed (their grants are
 * revoked with their membership), while they are banned, and when the app is disabled.
 */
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

/** Where the MCP server's protected resource metadata is served (RFC 9728). */
export const MCP_RESOURCE_METADATA_URL = `${APP_URL}/.well-known/oauth-protected-resource/api/mcp`;

/**
 * What an app may ask for: the workspace scopes, and refresh tokens (`offline_access`). A grant
 * lists every level up to the one allowed that the app asked for; it acts with the highest.
 */
export const OAUTH_SCOPES: readonly string[] = [...SCOPES, "offline_access"];

/** Where the provider is served, and the issuer it names in its metadata. */
export const OAUTH_ISSUER = `${APP_URL}/api/auth`;

/** The client discovery a client id metadata document verified (`@better-auth/cimd`). */
const CIMD_DISCOVERY = "cimd";

/** Longest app name shown (activity, the consent page, the connected apps list). */
const APP_NAME_MAX_LENGTH = 60;

/**
 * How the provider stores its tokens (access and refresh tokens, authorization codes) and how a
 * presented one is looked up: base64url sha256.
 */
export const hashOAuthToken = (token: string) =>
  createHash("sha256").update(token).digest("base64url");

/** Whether a bearer token is an OAuth access token (`deo_…`). */
export const isOAuthToken = (token: string) => token.startsWith(OAUTH_TOKEN_PREFIX);

/**
 * The app behind an OAuth client. A client id metadata document's client id is the URL it is
 * served from, so its host vouches for the app; a dynamically registered client's name is only
 * its own claim.
 */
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

/** "Claude via Ada", or "Claude (unverified) via Ada": what activity names the app's changes by. */
export const grantActorName = (app: AppIdentity, personName: string) =>
  `${app.name}${app.verifiedDomain === null ? " (unverified)" : ""} via ${personName}`;

/** A verified OAuth access token: the grant it acts through, for whom, and with what. */
export interface OAuthPrincipal {
  /** The grant (`oauth_consent.id`): what activity records and runs remember it by. */
  consentId: string;
  /** "Claude via Ada" (see `grantActorName`). */
  name: string;
  organizationId: string;
  /** The grantor's role in the workspace as it is now. */
  role: MemberRole;
  /** The highest of the token's scopes that the grant still holds. */
  scope: Scope;
  /** The person who granted it: the app acts for them. */
  userId: string;
}

type OAuthAuthResult =
  | {
      /**
       * The thumbprint of the DPoP key the token is bound to (RFC 9449 `cnf.jkt`): it is presented
       * with a proof of that key. Null for a bearer token.
       */
      dpopKey: string | null;
      grant: OAuthPrincipal;
      ok: true;
    }
  | { message: string; ok: false };

/**
 * A grant with what decides whether it may act: its app, the grantor's membership and ban. Its
 * `consent` is null when a token's grant is gone (revoked).
 */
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

/** The grantor's membership in the grant's workspace. */
const grantorMembership = and(
  eq(member.organizationId, oauthConsent.referenceId),
  eq(member.userId, oauthConsent.userId),
);

/** A presented access token (by its stored hash) with its grant, in one query. */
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

/**
 * Whether a grant may act now: it exists for a workspace, its app isn't disabled, and the person
 * who granted it is still a member there and not banned.
 */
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

/**
 * Resolves a presented OAuth access token, and the DPoP key it is bound to. Never throws for a bad
 * token; the result says why it failed: unknown, expired or revoked, not issued for the MCP
 * server, or a grant that may no longer act (`standingOf`).
 */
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

/** A grant (by its consent's id) with what decides whether it may act, in one query. */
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

/**
 * The grant `consentId` of workspace `organizationId` as it may act now (`standingOf`), with the
 * highest scope it holds: for what an app asked for earlier and runs later (a change it waited on
 * approval for), when no token of its is at hand. Never throws for a grant that can't act.
 */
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
