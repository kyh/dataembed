// Only a token's sha256 is stored. A key acts for its creator with their standing now, as
// `key-state.ts` reads it: it carries their current role, so a demoted admin's key loses admin power.
import { createHash, randomBytes } from "node:crypto";

import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { and, eq, isNull, lt, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";

import type { StatedKey } from "./key-state";
import { readKeys } from "./key-state";

const API_KEY_PREFIX = "de_";
const TOKEN_BYTES = 32;
const DISPLAY_CHARS = 4;
const LAST_USED_RESOLUTION_MS = 60_000;
const BEARER = /^Bearer\s+(?<token>\S+)$/iu;

export interface ApiKeyPrincipal {
  creatorId: string;
  creatorRole: MemberRole;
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

/** Only an active key acts; any other is refused with why (`key-state.ts`). */
const authResult = ({ key, state }: StatedKey): ApiKeyAuthResult =>
  state.status === "active"
    ? {
        key: { ...state.acting, id: key.id, name: key.name, organizationId: key.organizationId },
        ok: true,
      }
    : { message: state.refusal, ok: false };

export const authenticateApiKey = async (token: string): Promise<ApiKeyAuthResult> => {
  const now = new Date();
  const [found] = await readKeys({ by: "hash", hash: hashApiKey(token) }, now);
  if (!found) {
    return { message: "Invalid API key.", ok: false };
  }
  const result = authResult(found);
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
  const [found] = await readKeys({ by: "id", id: keyId, organizationId }, new Date());
  return found ? authResult(found) : { message: "This API key no longer exists.", ok: false };
};
