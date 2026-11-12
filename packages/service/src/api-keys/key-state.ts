// What a key can do now. Its status is derived on every read, never stored: it depends on the clock
// and on its creator's standing through the membership it was made with. A rejoin makes a new
// member.id, so a key from before stays dead; a ban only pauses it, since it can be lifted. A key is
// the plugin's `apikey` row with ours (`api_key_issuer`): one without ours is no key of ours.
import type { Scope } from "@repo/contract/access";
import type { ApiKey } from "@repo/contract/ai/ai-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { and, desc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKeyIssuer } from "@repo/db/drizzle-schema";
import { apikey, member, user } from "@repo/db/drizzle-schema-auth";

import { API_KEY_PREFIX } from "../auth/api-keys";
import { grantorStanding, standingColumns } from "../workspace/standing";

export const REVOKED_REFUSAL = "This API key has been revoked.";
export const EXPIRED_REFUSAL = "This API key has expired.";

/** Every status but active carries why the key is refused when presented. */
export type KeyState =
  | { acting: { creatorId: string; creatorRole: MemberRole; scope: Scope }; status: "active" }
  | { reason: "creator_suspended"; refusal: string; status: "paused" }
  | { reason: "creator_left"; refusal: string; status: "dead" }
  | { expiresAt: Date; refusal: string; status: "expired" }
  | { refusal: string; revokedAt: Date; status: "revoked" };

/** Each lookup is held to its workspace. */
export type KeyLookup =
  | { by: "id"; id: string; organizationId: string }
  | { by: "workspace"; organizationId: string };

/** The plugin's columns a key's state and entry read: never its hash. */
const keyColumns = {
  createdAt: apikey.createdAt,
  expiresAt: apikey.expiresAt,
  id: apikey.id,
  lastRequest: apikey.lastRequest,
  name: apikey.name,
  start: apikey.start,
};

const whereOf = (lookup: KeyLookup) => {
  switch (lookup.by) {
    case "id": {
      return and(
        eq(apiKeyIssuer.organizationId, lookup.organizationId),
        eq(apiKeyIssuer.keyId, lookup.id),
      );
    }
    case "workspace": {
      return eq(apiKeyIssuer.organizationId, lookup.organizationId);
    }
    default: {
      throw lookup satisfies never;
    }
  }
};

const selectKeys = (lookup: KeyLookup) =>
  db
    .select({ creator: standingColumns, issuer: apiKeyIssuer, key: keyColumns })
    .from(apiKeyIssuer)
    .innerJoin(
      apikey,
      and(eq(apikey.referenceId, apiKeyIssuer.organizationId), eq(apikey.id, apiKeyIssuer.keyId)),
    )
    .leftJoin(
      member,
      and(
        eq(member.organizationId, apiKeyIssuer.organizationId),
        eq(member.id, apiKeyIssuer.creatorMemberId),
      ),
    )
    .leftJoin(user, eq(user.id, apiKeyIssuer.createdBy))
    .where(whereOf(lookup))
    .orderBy(desc(apikey.createdAt), desc(apikey.id));

export type KeyRow = Awaited<ReturnType<typeof selectKeys>>[number];

export interface StatedKey {
  apiKey: ApiKey;
  row: KeyRow;
  state: KeyState;
}

/** First match wins: revoked, expired, its creator gone, its creator suspended. */
export const keyStateOf = ({ creator, issuer, key }: KeyRow, now: Date): KeyState => {
  if (issuer.revokedAt !== null) {
    return { refusal: REVOKED_REFUSAL, revokedAt: issuer.revokedAt, status: "revoked" };
  }
  if (key.expiresAt !== null && key.expiresAt <= now) {
    return { expiresAt: key.expiresAt, refusal: EXPIRED_REFUSAL, status: "expired" };
  }
  const standing = grantorStanding("api_key", creator, now);
  switch (standing.kind) {
    case "left": {
      return { reason: "creator_left", refusal: standing.message, status: "dead" };
    }
    case "suspended": {
      return { reason: "creator_suspended", refusal: standing.message, status: "paused" };
    }
    case "member": {
      return {
        acting: { creatorId: standing.userId, creatorRole: standing.role, scope: issuer.scope },
        status: "active",
      };
    }
    default: {
      throw standing satisfies never;
    }
  }
};

const toApiKey = ({ creator, issuer, key }: KeyRow, state: KeyState): ApiKey => {
  const fields = {
    createdAt: key.createdAt.toISOString(),
    createdByName: creator.name,
    id: issuer.keyId,
    issuedByName: issuer.issuedByName,
    lastUsedAt: key.lastRequest?.toISOString() ?? null,
    // Every key is made with a name (`createApiKey`); the plugin's column allows none.
    name: key.name ?? "",
    prefix: `${key.start ?? API_KEY_PREFIX}…`,
    scope: issuer.scope,
  };
  const expiresAt = key.expiresAt?.toISOString() ?? null;
  switch (state.status) {
    case "active": {
      return { ...fields, expiresAt, status: "active" };
    }
    case "paused": {
      return { ...fields, expiresAt, reason: state.reason, status: "paused" };
    }
    case "dead": {
      return { ...fields, reason: state.reason, status: "dead" };
    }
    case "expired": {
      return { ...fields, expiresAt: state.expiresAt.toISOString(), status: "expired" };
    }
    case "revoked": {
      return { ...fields, revokedAt: state.revokedAt.toISOString(), status: "revoked" };
    }
    default: {
      throw state satisfies never;
    }
  }
};

/** Newest first; a miss is none. */
export const readKeys = async (lookup: KeyLookup, now: Date): Promise<StatedKey[]> => {
  const rows = await selectKeys(lookup);
  return rows.map((row) => {
    const state = keyStateOf(row, now);
    return { apiKey: toApiKey(row, state), row, state };
  });
};
