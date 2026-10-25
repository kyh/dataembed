/**
 * Workspace API keys as a credential: `Authorization: Bearer de_…` on `/api/v1`, `/api/orpc` and
 * `/api/mcp`. Only the sha256 of a token is stored; a lookup hashes the presented token and finds
 * the row by that hash. `last_used_at` is refreshed at most once a minute per key.
 *
 * A key acts for the person who created it, with their standing as it is now: it stops working
 * once they leave the workspace (and stays dead if they are invited back), pauses while their
 * account is banned, and carries their current role, so a demoted admin's key loses admin power.
 */
import { createHash, randomBytes } from "node:crypto";

import type { ApiKeyScope } from "@repo/contract/ai/ai-schema";
import { apiKeyScopeSchema } from "@repo/contract/ai/ai-schema";
import type { SQL } from "@repo/db";
import { and, eq, isNull, lt, or, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { member, user } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { isBanActive } from "../workspace/membership";

export const API_KEY_PREFIX = "de_";
const TOKEN_BYTES = 32;
/** Characters of the token shown in lists after the prefix (`de_7f3a…`). */
const DISPLAY_CHARS = 4;
const LAST_USED_RESOLUTION_MS = 60_000;
const BEARER = /^Bearer\s+(?<token>\S+)$/iu;

/** A resolved API key: the workspace it belongs to and what it may do. */
export interface ApiKeyPrincipal {
  /**
   * The creator's membership role in the key's workspace as it is now (better-auth's value:
   * `owner`, `admin`, `member` or a comma-separated list): admin-only operations check it.
   */
  creatorRole: string;
  id: string;
  name: string;
  organizationId: string;
  scopes: ApiKeyScope[];
}

export type ApiKeyAuthResult = { key: ApiKeyPrincipal; ok: true } | { message: string; ok: false };

export interface GeneratedApiKey {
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

/** The `de_…` bearer token of a request, or null (other bearer tokens are not API keys). */
export const bearerApiKey = (headers: Headers) => {
  const token = BEARER.exec(headers.get("authorization")?.trim() ?? "")?.groups?.token;
  return token?.startsWith(API_KEY_PREFIX) ? token : null;
};

const isApiKeyScope = (scope: string): scope is ApiKeyScope =>
  apiKeyScopeSchema.safeParse(scope).success;

const touchLastUsed = async (id: string, now: Date) => {
  const threshold = new Date(now.getTime() - LAST_USED_RESOLUTION_MS);
  await db
    .update(apiKey)
    .set({ lastUsedAt: now })
    .where(and(eq(apiKey.id, id), or(isNull(apiKey.lastUsedAt), lt(apiKey.lastUsedAt, threshold))));
};

/**
 * A key with its creator's membership and ban. The membership is the one the key was made under
 * (`creator_member_id`) when the key records it; for older keys, the creator's current one.
 */
const loadKey = async (where: SQL) => {
  const [found] = await db
    .select({
      creatorBanExpires: user.banExpires,
      creatorBanned: user.banned,
      creatorJoinedAt: member.createdAt,
      creatorRole: member.role,
      key: apiKey,
    })
    .from(apiKey)
    .leftJoin(
      member,
      and(
        eq(member.organizationId, apiKey.organizationId),
        or(
          eq(member.id, apiKey.creatorMemberId),
          and(isNull(apiKey.creatorMemberId), eq(member.userId, apiKey.createdBy)),
        ),
      ),
    )
    .leftJoin(user, eq(user.id, apiKey.createdBy))
    .where(where)
    .limit(1);
  return found ?? null;
};

type LoadedKey = NonNullable<Awaited<ReturnType<typeof loadKey>>>;

type KeyStanding = { creatorRole: string; ok: true } | { message: string; ok: false };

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
 * the membership the key was made under, and not banned. A key records that membership's id: once
 * the row is gone the creator left, and the key is revoked on sight — rejoining creates a new
 * membership, so it doesn't revive keys made before leaving. Keys from before that column fall
 * back to comparing when the creator joined with when the key was made. A ban only pauses the key
 * (it can be lifted).
 */
const standingOf = async (found: LoadedKey, now: Date): Promise<KeyStanding> => {
  const { key } = found;
  if (key.revokedAt) {
    return refuse("This API key has been revoked.");
  }
  if (key.expiresAt && key.expiresAt <= now) {
    return refuse("This API key has expired.");
  }
  if (key.creatorMemberId !== null && found.creatorRole === null) {
    await revokeForGood(key.id);
    return refuse("This API key's creator left the workspace. Create a new key.");
  }
  if (found.creatorRole === null || found.creatorJoinedAt === null) {
    return refuse("This API key's creator is no longer a member of the workspace.");
  }
  // Legacy keys only: the two timestamps come from different clocks (app and database).
  if (key.creatorMemberId === null && found.creatorJoinedAt > key.createdAt) {
    await revokeForGood(key.id);
    return refuse(
      "This API key was created before its creator left the workspace. Create a new key.",
    );
  }
  if (isBanActive({ banExpires: found.creatorBanExpires, banned: found.creatorBanned }, now)) {
    return refuse("This API key's creator is suspended.");
  }
  return { creatorRole: found.creatorRole, ok: true };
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
  const standing = await standingOf(found, now);
  if (!standing.ok) {
    return standing;
  }
  const row = found.key;
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= LAST_USED_RESOLUTION_MS) {
    await touchLastUsed(row.id, now);
  }
  return {
    key: {
      creatorRole: standing.creatorRole,
      id: row.id,
      name: row.name,
      organizationId: row.organizationId,
      scopes: row.scopes.filter(isApiKeyScope),
    },
    ok: true,
  };
};

/**
 * Whether the key `keyId` may still act in `organizationId`, by the rules `authenticateApiKey`
 * applies to a presented token (for work a key started earlier, such as a run).
 */
export const apiKeyStillValid = async (keyId: string, organizationId: string) => {
  if (!z.uuid().safeParse(keyId).success) {
    return false;
  }
  const found = await loadKey(eq(apiKey.id, keyId));
  if (found?.key.organizationId !== organizationId) {
    return false;
  }
  const standing = await standingOf(found, new Date());
  return standing.ok;
};
