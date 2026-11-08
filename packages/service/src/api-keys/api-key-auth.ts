/**
 * Workspace API keys as a credential: `Authorization: Bearer de_…` on `/api/v1` and `/api/mcp`
 * (`/api/orpc` is the web app's and refuses every bearer). Only the sha256 of a token is stored; a lookup hashes the presented token and finds
 * the row by that hash. `last_used_at` is refreshed at most once a minute per key.
 *
 * A key acts for the person who created it, with their standing as it is now: it stops working
 * once they leave the workspace (and stays dead if they are invited back), pauses while their
 * account is banned, and carries their current role, so a demoted admin's key loses admin power.
 * A key an agent made with another key (`issued_by_key_id`) is revoked with it, in the same
 * transaction (`api-keys.ts`), so authenticating one needs no lookup of its parent.
 */
import { createHash, randomBytes } from "node:crypto";

import type { Scope } from "@repo/contract/access";
import { highestScope } from "@repo/contract/access";
import { isUuid } from "@repo/contract/crm/ref-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import type { SQL } from "@repo/db";
import { and, eq, isNull, lt, or, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { member, user } from "@repo/db/drizzle-schema-auth";

import { isBanActive } from "../workspace/membership";
import { strongestRole } from "../workspace/workspace-context";

const API_KEY_PREFIX = "de_";
const TOKEN_BYTES = 32;
/** Characters of the token shown in lists after the prefix (`de_7f3a…`). */
const DISPLAY_CHARS = 4;
const LAST_USED_RESOLUTION_MS = 60_000;
const BEARER = /^Bearer\s+(?<token>\S+)$/iu;

/** A resolved API key: the workspace it belongs to, whom it acts for, and what it may do. */
export interface ApiKeyPrincipal {
  /** The person who created it: the key acts for them. */
  creatorId: string;
  /** The creator's role in the key's workspace as it is now: what their role allows, it allows. */
  creatorRole: MemberRole;
  /** When it stops working; null for a key that never expires. */
  expiresAt: Date | null;
  id: string;
  name: string;
  organizationId: string;
  /** What it may do, capped by `creatorRole` where it acts. */
  scope: Scope;
}

type ApiKeyAuthResult = { key: ApiKeyPrincipal; ok: true } | { message: string; ok: false };

interface GeneratedApiKey {
  /** sha256 of `token`, hex: what `api_key.hash` stores. */
  hash: string;
  /** Display prefix for `api_key.prefix`. */
  prefix: string;
  /** The full token, shown to the user once. */
  token: string;
}

export const hashApiKey = (token: string) => createHash("sha256").update(token).digest("hex");

/** A fresh random token with its hash and display prefix. */
export const generateApiKey = (): GeneratedApiKey => {
  const token = `${API_KEY_PREFIX}${randomBytes(TOKEN_BYTES).toString("base64url")}`;
  return {
    hash: hashApiKey(token),
    prefix: `${token.slice(0, API_KEY_PREFIX.length + DISPLAY_CHARS)}…`,
    token,
  };
};

/** The bearer token a request carries (`Authorization: Bearer …`), or null. */
export const bearerToken = (headers: Headers) =>
  BEARER.exec(headers.get("authorization")?.trim() ?? "")?.groups?.token ?? null;

/** Whether a bearer token is a workspace API key (`de_…`). */
export const isApiKeyToken = (token: string) => token.startsWith(API_KEY_PREFIX);

const touchLastUsed = async (id: string, now: Date) => {
  const threshold = new Date(now.getTime() - LAST_USED_RESOLUTION_MS);
  await db
    .update(apiKey)
    .set({ lastUsedAt: now })
    .where(and(eq(apiKey.id, id), or(isNull(apiKey.lastUsedAt), lt(apiKey.lastUsedAt, threshold))));
};

/** A key with its creator's membership (the one it was made under) and ban. */
const loadKey = async (where: SQL) => {
  const [found] = await db
    .select({
      creatorBanExpires: user.banExpires,
      creatorBanned: user.banned,
      creatorRole: member.role,
      key: apiKey,
    })
    .from(apiKey)
    .leftJoin(
      member,
      and(eq(member.organizationId, apiKey.organizationId), eq(member.id, apiKey.creatorMemberId)),
    )
    .leftJoin(user, eq(user.id, apiKey.createdBy))
    .where(where)
    .limit(1);
  return found ?? null;
};

type LoadedKey = NonNullable<Awaited<ReturnType<typeof loadKey>>>;

type KeyStanding =
  | { creatorId: string; creatorRole: MemberRole; ok: true }
  | { message: string; ok: false };

const refuse = (message: string): KeyStanding => ({ message, ok: false });

/** Revokes a key for good (its creator's membership ended); a no-op when already revoked. */
const revokeForGood = async (keyId: string) => {
  await db
    .update(apiKey)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(apiKey.id, keyId), isNull(apiKey.revokedAt)));
};

/**
 * Whether a stored key may act now: not revoked or expired, its creator still a member through
 * the membership the key was made under (`creator_member_id`), and not banned. Once that
 * membership row is gone the creator left, and the key is revoked on sight — rejoining creates a
 * new membership, so it doesn't revive keys made before leaving. A ban only pauses the key (it
 * can be lifted).
 */
const standingOf = async (found: LoadedKey, now: Date): Promise<KeyStanding> => {
  const { key } = found;
  if (key.revokedAt) {
    return refuse("This API key has been revoked.");
  }
  if (key.expiresAt && key.expiresAt <= now) {
    return refuse("This API key has expired.");
  }
  if (found.creatorRole === null || key.createdBy === null) {
    await revokeForGood(key.id);
    return refuse("This API key's creator left the workspace. Create a new key.");
  }
  if (isBanActive({ banExpires: found.creatorBanExpires, banned: found.creatorBanned }, now)) {
    return refuse("This API key's creator is suspended.");
  }
  return { creatorId: key.createdBy, creatorRole: strongestRole(found.creatorRole), ok: true };
};

/** A stored key as it may act now (`standingOf`), with the highest scope it holds. */
const resolvedKey = async (found: LoadedKey, now: Date): Promise<ApiKeyAuthResult> => {
  const standing = await standingOf(found, now);
  if (!standing.ok) {
    return standing;
  }
  const row = found.key;
  const scope = highestScope(row.scopes);
  if (scope === null) {
    return { message: "This key has no scope it can act with. Create a new one.", ok: false };
  }
  return {
    key: {
      creatorId: standing.creatorId,
      creatorRole: standing.creatorRole,
      expiresAt: row.expiresAt,
      id: row.id,
      name: row.name,
      organizationId: row.organizationId,
      scope,
    },
    ok: true,
  };
};

/**
 * Resolves a presented token. Never throws for a bad token; the result says why it failed (see
 * `standingOf` for what keeps a key working).
 */
export const authenticateApiKey = async (token: string): Promise<ApiKeyAuthResult> => {
  const found = await loadKey(eq(apiKey.hash, hashApiKey(token)));
  if (!found) {
    return { message: "Invalid API key.", ok: false };
  }
  const now = new Date();
  const result = await resolvedKey(found, now);
  const { lastUsedAt } = found.key;
  if (
    result.ok &&
    (!lastUsedAt || now.getTime() - lastUsedAt.getTime() >= LAST_USED_RESOLUTION_MS)
  ) {
    await touchLastUsed(found.key.id, now);
  }
  return result;
};

/**
 * The key `keyId` of workspace `organizationId` as it may act now, by the rules a presented token
 * is held to: for what a key asked for earlier and runs later (a change it waited on approval
 * for). Never throws for a key that can't.
 */
export const apiKeyPrincipalById = async (
  keyId: string,
  organizationId: string,
): Promise<ApiKeyAuthResult> => {
  const found = isUuid(keyId) ? await loadKey(eq(apiKey.id, keyId)) : null;
  if (found?.key.organizationId !== organizationId) {
    return { message: "This API key no longer exists.", ok: false };
  }
  return await resolvedKey(found, new Date());
};
