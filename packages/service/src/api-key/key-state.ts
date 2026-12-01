import type { Scope } from "@repo/contract/access";
import type { ApiKey } from "@repo/contract/api-key/api-key-schema";
import type { MemberRole } from "@repo/contract/member/member-schema";
import { and, desc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKeyIssuances } from "@repo/db/drizzle-schema";
import { apiKeys, members, users } from "@repo/db/drizzle-schema-auth";

import { API_KEY_PREFIX } from "../auth/api-key-plugin.ts";
import { grantorStanding, standingColumns } from "../workspace/standing.ts";

export const REVOKED_REFUSAL = "This API key has been revoked.";
export const EXPIRED_REFUSAL = "This API key has expired.";

/** Every status but active carries why the key is refused when presented. */
export type KeyState =
  | { acting: { creatorId: string; creatorRole: MemberRole; scope: Scope }; status: "active" }
  | { reason: "creator_left"; refusal: string; status: "dead" }
  | { expiresAt: Date; refusal: string; status: "expired" }
  | { refusal: string; revokedAt: Date; status: "revoked" };

/** Each lookup is held to its workspace. */
export type KeyLookup =
  | { by: "id"; id: string; workspaceId: string }
  | { by: "workspace"; workspaceId: string };

const keyColumns = {
  createdAt: apiKeys.createdAt,
  expiresAt: apiKeys.expiresAt,
  id: apiKeys.id,
  lastRequest: apiKeys.lastRequest,
  name: apiKeys.name,
  start: apiKeys.start,
};

const whereOf = (lookup: KeyLookup) => {
  switch (lookup.by) {
    case "id": {
      return and(
        eq(apiKeyIssuances.workspaceId, lookup.workspaceId),
        eq(apiKeyIssuances.apiKeyId, lookup.id),
      );
    }

    case "workspace": {
      return eq(apiKeyIssuances.workspaceId, lookup.workspaceId);
    }

    default: {
      const exhaustive: never = lookup;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const selectKeys = (lookup: KeyLookup) =>
  db
    .select({ creator: standingColumns, issuance: apiKeyIssuances, key: keyColumns })
    .from(apiKeyIssuances)
    .innerJoin(
      apiKeys,
      and(
        eq(apiKeys.workspaceId, apiKeyIssuances.workspaceId),
        eq(apiKeys.id, apiKeyIssuances.apiKeyId),
      ),
    )
    .leftJoin(
      members,
      and(
        eq(members.workspaceId, apiKeyIssuances.workspaceId),
        eq(members.id, apiKeyIssuances.createdByMemberId),
      ),
    )
    .leftJoin(users, eq(users.id, apiKeyIssuances.createdByUserId))
    .where(whereOf(lookup))
    .orderBy(desc(apiKeys.createdAt), desc(apiKeys.id));

export type KeyRow = Awaited<ReturnType<typeof selectKeys>>[number];

export interface StatedKey {
  apiKey: ApiKey;
  row: KeyRow;
  state: KeyState;
}

/** First match wins: revoked, expired, its creator gone. */
export const keyStateOf = ({ creator, issuance, key }: KeyRow, now: Date) => {
  if (issuance.revokedAt !== null) {
    return {
      refusal: REVOKED_REFUSAL,
      revokedAt: issuance.revokedAt,
      status: "revoked",
    } satisfies KeyState;
  }

  if (key.expiresAt !== null && key.expiresAt <= now) {
    return {
      expiresAt: key.expiresAt,
      refusal: EXPIRED_REFUSAL,
      status: "expired",
    } satisfies KeyState;
  }

  const standing = grantorStanding("api_key", creator);

  switch (standing.kind) {
    case "left": {
      return {
        reason: "creator_left",
        refusal: standing.message,
        status: "dead",
      } satisfies KeyState;
    }

    case "member": {
      return {
        acting: { creatorId: standing.userId, creatorRole: standing.role, scope: issuance.scope },
        status: "active",
      } satisfies KeyState;
    }

    default: {
      const exhaustive: never = standing;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const toApiKey = ({ creator, issuance, key }: KeyRow, state: KeyState) => {
  const fields = {
    createdAt: key.createdAt.toISOString(),
    createdByName: creator.name,
    id: issuance.apiKeyId,
    issuedByName: issuance.issuedByName,
    lastUsedAt: key.lastRequest?.toISOString() ?? null,
    name: key.name ?? "",
    prefix: `${key.start ?? API_KEY_PREFIX}…`,
    scope: issuance.scope,
  };

  const expiresAt = key.expiresAt?.toISOString() ?? null;

  switch (state.status) {
    case "active": {
      return { ...fields, expiresAt, status: "active" } satisfies ApiKey;
    }

    case "dead": {
      return { ...fields, reason: state.reason, status: "dead" } satisfies ApiKey;
    }

    case "expired": {
      return {
        ...fields,
        expiresAt: state.expiresAt.toISOString(),
        status: "expired",
      } satisfies ApiKey;
    }

    case "revoked": {
      return {
        ...fields,
        revokedAt: state.revokedAt.toISOString(),
        status: "revoked",
      } satisfies ApiKey;
    }

    default: {
      const exhaustive: never = state;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** Newest first; a miss is none. */
export const readKeys = async (lookup: KeyLookup, now: Date) => {
  const rows = await selectKeys(lookup);

  return rows.map((row) => {
    const state = keyStateOf(row, now);

    return { apiKey: toApiKey(row, state), row, state };
  });
};
