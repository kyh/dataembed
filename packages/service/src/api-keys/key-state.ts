// What a key can do now. Its status is derived on every read, never stored: it depends on the clock
// and on its creator's standing through the membership it was made with. A rejoin makes a new
// member.id, so a key from before stays dead; a ban only pauses it, since it can be lifted.
import type { Scope } from "@repo/contract/access";
import { highestScope } from "@repo/contract/access";
import type { ApiKey } from "@repo/contract/ai/ai-schema";
import { isUuid } from "@repo/contract/crm/ref-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { and, desc, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { member, user } from "@repo/db/drizzle-schema-auth";

import { grantorStanding, standingColumns } from "../workspace/standing";

/** Every status but active carries why the key is refused when presented. */
export type KeyState =
  | { acting: { creatorId: string; creatorRole: MemberRole; scope: Scope }; status: "active" }
  | { reason: "creator_suspended"; refusal: string; scope: Scope; status: "paused" }
  | { reason: "creator_left" | "no_scope"; refusal: string; status: "dead" }
  | { expiresAt: Date; refusal: string; status: "expired" }
  | { refusal: string; revokedAt: Date; status: "revoked" };

/** Every lookup but the token's hash is held to its workspace. */
export type KeyLookup =
  | { by: "hash"; hash: string }
  | { by: "id"; id: string; organizationId: string }
  | { by: "name"; name: string; organizationId: string }
  | { by: "workspace"; organizationId: string };

export interface KeyRow {
  creator: NonNullable<Parameters<typeof grantorStanding>[1]>;
  key: typeof apiKey.$inferSelect;
}

export interface StatedKey {
  apiKey: ApiKey;
  key: KeyRow["key"];
  state: KeyState;
}

const NO_SCOPE = "This key has no scope it can act with. Create a new one.";

/** First match wins: revoked, expired, its creator gone, no scope, its creator suspended. */
export const keyStateOf = ({ creator, key }: KeyRow, now: Date): KeyState => {
  if (key.revokedAt !== null) {
    return {
      refusal: "This API key has been revoked.",
      revokedAt: key.revokedAt,
      status: "revoked",
    };
  }
  if (key.expiresAt !== null && key.expiresAt <= now) {
    return { expiresAt: key.expiresAt, refusal: "This API key has expired.", status: "expired" };
  }
  const standing = grantorStanding("api_key", creator, now);
  if (standing.kind === "left") {
    return { reason: "creator_left", refusal: standing.message, status: "dead" };
  }
  const scope = highestScope(key.scopes);
  if (scope === null) {
    return { reason: "no_scope", refusal: NO_SCOPE, status: "dead" };
  }
  if (standing.kind === "suspended") {
    return { reason: "creator_suspended", refusal: standing.message, scope, status: "paused" };
  }
  return {
    acting: { creatorId: standing.userId, creatorRole: standing.role, scope },
    status: "active",
  };
};

const toApiKey = ({ creator, key }: KeyRow, state: KeyState): ApiKey => {
  const fields = {
    createdAt: key.createdAt.toISOString(),
    createdByName: creator.name,
    id: key.id,
    issuedByName: key.issuedByName,
    lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
    name: key.name,
    prefix: key.prefix,
  };
  const expiresAt = key.expiresAt?.toISOString() ?? null;
  const scope = highestScope(key.scopes);
  switch (state.status) {
    case "active": {
      return { ...fields, expiresAt, scope: state.acting.scope, status: "active" };
    }
    case "paused": {
      return { ...fields, expiresAt, reason: state.reason, scope: state.scope, status: "paused" };
    }
    case "dead": {
      return { ...fields, reason: state.reason, scope, status: "dead" };
    }
    case "expired": {
      return { ...fields, expiresAt: state.expiresAt.toISOString(), scope, status: "expired" };
    }
    case "revoked": {
      return { ...fields, revokedAt: state.revokedAt.toISOString(), scope, status: "revoked" };
    }
    default: {
      throw state satisfies never;
    }
  }
};

const whereOf = (lookup: KeyLookup) => {
  switch (lookup.by) {
    case "hash": {
      return eq(apiKey.hash, lookup.hash);
    }
    case "id": {
      return isUuid(lookup.id)
        ? and(eq(apiKey.organizationId, lookup.organizationId), eq(apiKey.id, lookup.id))
        : null;
    }
    case "name": {
      return and(
        eq(apiKey.organizationId, lookup.organizationId),
        sql`lower(${apiKey.name}) = lower(${lookup.name})`,
      );
    }
    case "workspace": {
      return eq(apiKey.organizationId, lookup.organizationId);
    }
    default: {
      throw lookup satisfies never;
    }
  }
};

/** Newest first; a miss is none. */
export const readKeys = async (lookup: KeyLookup, now: Date): Promise<StatedKey[]> => {
  const where = whereOf(lookup);
  if (where === null) {
    return [];
  }
  const rows = await db
    .select({ creator: standingColumns, key: apiKey })
    .from(apiKey)
    .leftJoin(
      member,
      and(eq(member.organizationId, apiKey.organizationId), eq(member.id, apiKey.creatorMemberId)),
    )
    .leftJoin(user, eq(user.id, apiKey.createdBy))
    .where(where)
    .orderBy(desc(apiKey.createdAt), desc(apiKey.id));
  return rows.map((row) => {
    const state = keyStateOf(row, now);
    return { apiKey: toApiKey(row, state), key: row.key, state };
  });
};
