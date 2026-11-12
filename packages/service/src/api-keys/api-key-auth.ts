// The api-key plugin verifies a token (`auth.api.verifyApiKey`). A key then acts for its creator
// with their standing now, as `key-state.ts` reads it: it carries their current role, so a demoted
// admin's key loses admin power.
import { API_KEY_ERROR_CODES } from "@better-auth/api-key";
import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";

import { API_KEY_PREFIX, apiKeyAuth } from "../auth/api-keys";
import type { StatedKey } from "./key-state";
import { EXPIRED_REFUSAL, readKeys, REVOKED_REFUSAL } from "./key-state";

const BEARER = /^Bearer\s+(?<token>\S+)$/iu;
const INVALID_KEY = "Invalid API key.";

export interface ApiKeyPrincipal {
  creatorId: string;
  creatorRole: MemberRole;
  id: string;
  name: string;
  organizationId: string;
  scope: Scope;
}

type ApiKeyAuthResult = { key: ApiKeyPrincipal; ok: true } | { message: string; ok: false };

export const bearerToken = (headers: Headers) =>
  BEARER.exec(headers.get("authorization")?.trim() ?? "")?.groups?.token ?? null;

export const isApiKeyToken = (token: string) => token.startsWith(API_KEY_PREFIX);

/** Only an active key acts; any other is refused with why (`key-state.ts`). */
const authResult = ({ apiKey, row, state }: StatedKey): ApiKeyAuthResult =>
  state.status === "active"
    ? {
        key: {
          ...state.acting,
          id: apiKey.id,
          name: apiKey.name,
          organizationId: row.issuer.organizationId,
        },
        ok: true,
      }
    : { message: state.refusal, ok: false };

/** The plugin refuses a revoked key as disabled, and deletes an expired one as it refuses it. */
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

export const authenticateApiKey = async (token: string): Promise<ApiKeyAuthResult> => {
  const verified = await apiKeyAuth().api.verifyApiKey({ body: { key: token } });
  if (!verified.valid || verified.key === null) {
    return { message: pluginRefusal(verified.error?.code), ok: false };
  }
  const { id, referenceId } = verified.key;
  const [found] = await readKeys({ by: "id", id, organizationId: referenceId }, new Date());
  return found ? authResult(found) : { message: INVALID_KEY, ok: false };
};

/** For a key's deferred call (an approved change), held to the rules a presented token is. */
export const apiKeyPrincipalById = async (
  keyId: string,
  organizationId: string,
): Promise<ApiKeyAuthResult> => {
  const [found] = await readKeys({ by: "id", id: keyId, organizationId }, new Date());
  return found ? authResult(found) : { message: "This API key no longer exists.", ok: false };
};
