// Only a token's sha256 is stored. A key acts for its creator with their standing now: it dies once
// they leave (and stays dead if they rejoin), pauses while they're banned, and carries their current
// role, so a demoted admin's key loses admin power.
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
const DISPLAY_CHARS = 4;
const LAST_USED_RESOLUTION_MS = 60_000;
const BEARER = /^Bearer\s+(?<token>\S+)$/iu;

export interface ApiKeyPrincipal {
  creatorId: string;
  creatorRole: MemberRole;
  expiresAt: Date | null;
  id: string;
  name: string;
  organizationId: string;
  scope: Scope;
}

type ApiKeyAuthResult = { key: ApiKeyPrincipal; ok: true } | { message: string; ok: false };

interface GeneratedApiKey {
  hash: string;
  prefix: string;
  token: string;
}

export const hashApiKey = (token: string) => createHash("sha256").update(token).digest("hex");

export const generateApiKey = (): GeneratedApiKey => {
  const token = `${API_KEY_PREFIX}${randomBytes(TOKEN_BYTES).toString("base64url")}`;
  return {
    hash: hashApiKey(token),
    prefix: `${token.slice(0, API_KEY_PREFIX.length + DISPLAY_CHARS)}…`,
    token,
  };
};

export const bearerToken = (headers: Headers) =>
  BEARER.exec(headers.get("authorization")?.trim() ?? "")?.groups?.token ?? null;

export const isApiKeyToken = (token: string) => token.startsWith(API_KEY_PREFIX);

const touchLastUsed = async (id: string, now: Date) => {
  const threshold = new Date(now.getTime() - LAST_USED_RESOLUTION_MS);
  await db
    .update(apiKey)
    .set({ lastUsedAt: now })
    .where(and(eq(apiKey.id, id), or(isNull(apiKey.lastUsedAt), lt(apiKey.lastUsedAt, threshold))));
};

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

const revokeForGood = async (keyId: string) => {
  await db
    .update(apiKey)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(apiKey.id, keyId), isNull(apiKey.revokedAt)));
};

// Rejoining creates a new membership, so it doesn't revive keys made before leaving; a ban only
// pauses the key, since it can be lifted.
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

/** For a key's deferred call (an approved change), held to the rules a presented token is. */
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
