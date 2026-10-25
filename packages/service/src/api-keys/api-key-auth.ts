/**
 * Workspace API keys as a credential: `Authorization: Bearer de_…` on `/api/v1`, `/api/orpc` and
 * `/api/mcp`. Only the sha256 of a token is stored; a lookup hashes the presented token and finds
 * the row by that hash. `last_used_at` is refreshed at most once a minute per key.
 */
import { createHash, randomBytes } from "node:crypto";

import type { ApiKeyScope } from "@repo/contract/ai/ai-schema";
import { apiKeyScopeSchema } from "@repo/contract/ai/ai-schema";
import { and, eq, isNull, lt, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { member } from "@repo/db/drizzle-schema-auth";

export const API_KEY_PREFIX = "de_";
const TOKEN_BYTES = 32;
/** Characters of the token shown in lists after the prefix (`de_7f3a…`). */
const DISPLAY_CHARS = 4;
const LAST_USED_RESOLUTION_MS = 60_000;
const BEARER = /^Bearer\s+(?<token>\S+)$/iu;

/** A resolved API key: the workspace it belongs to and what it may do. */
export interface ApiKeyPrincipal {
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
 * Resolves a presented token. Never throws for a bad token; the result says why it failed. A key
 * acts for the person who created it, so it stops working once they leave the workspace (or
 * their account is gone).
 */
export const authenticateApiKey = async (token: string): Promise<ApiKeyAuthResult> => {
  const [found] = await db
    .select({ creatorMembership: member.id, key: apiKey })
    .from(apiKey)
    .leftJoin(
      member,
      and(eq(member.organizationId, apiKey.organizationId), eq(member.userId, apiKey.createdBy)),
    )
    .where(eq(apiKey.hash, hashApiKey(token)))
    .limit(1);
  if (!found) {
    return { message: "Invalid API key.", ok: false };
  }
  const row = found.key;
  if (row.revokedAt) {
    return { message: "This API key has been revoked.", ok: false };
  }
  const now = new Date();
  if (row.expiresAt && row.expiresAt <= now) {
    return { message: "This API key has expired.", ok: false };
  }
  if (found.creatorMembership === null) {
    return {
      message: "This API key's creator is no longer a member of the workspace.",
      ok: false,
    };
  }
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= LAST_USED_RESOLUTION_MS) {
    await touchLastUsed(row.id, now);
  }
  return {
    key: {
      id: row.id,
      name: row.name,
      organizationId: row.organizationId,
      scopes: row.scopes.filter(isApiKeyScope),
    },
    ok: true,
  };
};
