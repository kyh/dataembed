import { API_KEY_ERROR_CODES } from "@better-auth/api-key";
import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/member/member-schema";

import { API_KEY_PREFIX, apiKeyAuth } from "../auth/api-key-plugin.ts";
import type { StatedKey } from "./key-state.ts";
import { EXPIRED_REFUSAL, readKeys, REVOKED_REFUSAL } from "./key-state.ts";

const BEARER = /^Bearer\s+(?<token>\S+)$/iu;
const INVALID_KEY = "Invalid API key.";

export interface ApiKeyPrincipal {
  creatorId: string;
  creatorRole: MemberRole;
  id: string;
  name: string;
  workspaceId: string;
  scope: Scope;
}

type ApiKeyAuthResult = { key: ApiKeyPrincipal; ok: true } | { message: string; ok: false };

export const bearerToken = (headers: Headers) =>
  BEARER.exec(headers.get("authorization")?.trim() ?? "")?.groups?.token ?? null;

export const isApiKeyToken = (token: string) => token.startsWith(API_KEY_PREFIX);

const authResult = ({ apiKey, row, state }: StatedKey) =>
  (state.status === "active"
    ? {
        key: {
          ...state.acting,
          id: apiKey.id,
          name: apiKey.name,
          workspaceId: row.issuance.workspaceId,
        },
        ok: true,
      }
    : { message: state.refusal, ok: false }) satisfies ApiKeyAuthResult;

const pluginRefusal = (code: string | undefined) => {
  switch (code) {
    case API_KEY_ERROR_CODES.KEY_DISABLED.code: {
      return REVOKED_REFUSAL;
    }

    case API_KEY_ERROR_CODES.KEY_EXPIRED.code: {
      return EXPIRED_REFUSAL;
    }

    default: {
      return INVALID_KEY;
    }
  }
};

export const authenticateApiKey = async (token: string) => {
  const verified = await apiKeyAuth().api.verifyApiKey({ body: { key: token } });

  if (!verified.valid || verified.key === null) {
    return { message: pluginRefusal(verified.error?.code), ok: false } satisfies ApiKeyAuthResult;
  }

  const { id, referenceId: workspaceId } = verified.key;
  const [found] = await readKeys({ by: "id", id, workspaceId }, new Date());

  return (
    found ? authResult(found) : { message: INVALID_KEY, ok: false }
  ) satisfies ApiKeyAuthResult;
};

export const API_KEY_GONE = "This API key no longer exists.";

/** For a key's deferred call (an approved change), held to the rules a presented token is. */
export const apiKeyPrincipalById = async (keyId: string, workspaceId: string) => {
  const [found] = await readKeys({ by: "id", id: keyId, workspaceId }, new Date());

  return (
    found ? authResult(found) : { message: API_KEY_GONE, ok: false }
  ) satisfies ApiKeyAuthResult;
};
