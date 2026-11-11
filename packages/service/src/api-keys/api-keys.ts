// No key is more than what made it: within its creator's role ceiling, and a key an agent made (with
// a key, or through a connected app's grant) gets no higher scope and is revoked with it.
import type { Scope } from "@repo/contract/access";
import { highestScope, scopeReaches } from "@repo/contract/access";
import { isUuid } from "@repo/contract/crm/ref-schema";
import type { ApiKey, CreateApiKeyInput } from "@repo/contract/ai/ai-schema";
import { isLiveKey } from "@repo/contract/ai/ai-schema";
import type { SQL } from "@repo/db";
import { and, eq, inArray, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { oauthConsent } from "@repo/db/drizzle-schema-auth";

import type { DbExecutor } from "../crm/db-executor";
import { badRequest, forbidden, notFound } from "../crm/errors";
import { pickByIdOrName } from "../crm/names";
import { membershipIdOf } from "../workspace/membership";
import { grantRefusal, hasScope, scopeName } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { generateApiKey } from "./api-key-auth";
import { readKeys } from "./key-state";

/** Live keys only (`isLiveKey`): one that can't act again never blocks a new one. */
const MAX_LIVE_KEYS = 50;
const DAY_MS = 86_400_000;

/** By id, as `readKeys` reads it now; a miss is NOT_FOUND. */
const keyById = async (organizationId: string, id: string, now: Date) => {
  const [found] = await readKeys({ by: "id", id, organizationId }, now);
  if (!found) {
    throw notFound("No such API key in this workspace.");
  }
  return found.apiKey;
};

const assertGrantable = (workspace: WorkspaceContext, scope: Scope) => {
  const refusal = grantRefusal(workspace.role, scope, "grant");
  if (refusal !== null) {
    throw forbidden(refusal);
  }
  if (!hasScope(workspace, scope)) {
    const credential = workspace.actor.type === "oauth" ? "connection" : "key";
    throw forbidden(
      `This ${credential} doesn't have ${scopeName(scope)}, so a key it makes can't have it either.`,
    );
  }
};

const earliest = (a: Date | null, b: Date | null) => {
  if (a === null) {
    return b;
  }
  return b === null || a <= b ? a : b;
};

/** Refuses a key or grant that can't issue `scope` now; else the latest its key may expire. */
// The parent key or grant is held (`FOR SHARE`) until the key is stored, so a revoke or a consent
// narrowing it meanwhile either waits and then revokes the key too, or is what this reads.
const issuerExpiry = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  scope: Scope,
  now: Date,
): Promise<Date | null> => {
  const { actor, organizationId } = workspace;
  const { type } = actor;
  switch (type) {
    case "api_key": {
      const [parent] = await executor
        .select({ expiresAt: apiKey.expiresAt, revokedAt: apiKey.revokedAt })
        .from(apiKey)
        .where(and(eq(apiKey.organizationId, organizationId), eq(apiKey.id, actor.id)))
        .for("share");
      if (!parent) {
        throw forbidden("This key can't make keys: it no longer exists.");
      }
      if (parent.revokedAt !== null) {
        throw forbidden("This key can't make keys: it was revoked.");
      }
      if (parent.expiresAt !== null && parent.expiresAt <= now) {
        throw forbidden("This key can't make keys: it has expired.");
      }
      return parent.expiresAt;
    }
    case "oauth": {
      const [grant] = await executor
        .select({ scopes: oauthConsent.scopes })
        .from(oauthConsent)
        .where(and(eq(oauthConsent.id, actor.id), eq(oauthConsent.referenceId, organizationId)))
        .for("share");
      if (!grant) {
        throw forbidden("This connection can't make keys: it was revoked.");
      }
      const granted = highestScope(grant.scopes);
      if (granted === null || !scopeReaches(granted, scope)) {
        throw forbidden(
          `This connection doesn't have ${scopeName(scope)} any more, so a key it makes can't have it either.`,
        );
      }
      return null;
    }
    case "agent":
    case "user": {
      return null;
    }
    default: {
      throw type satisfies never;
    }
  }
};

export const createApiKey = async (
  workspace: WorkspaceContext,
  input: CreateApiKeyInput,
): Promise<{ apiKey: ApiKey; token: string }> => {
  const { actor, organizationId } = workspace;
  const { scope } = input;
  assertGrantable(workspace, scope);
  const now = new Date();
  const [keys, creatorMemberId] = await Promise.all([
    readKeys({ by: "workspace", organizationId }, now),
    membershipIdOf(organizationId, workspace.userId),
  ]);
  if (keys.filter(({ state }) => isLiveKey(state.status)).length >= MAX_LIVE_KEYS) {
    throw badRequest(
      `A workspace can have at most ${MAX_LIVE_KEYS} active or paused API keys. Revoke one first.`,
    );
  }
  if (creatorMemberId === null) {
    throw forbidden("Only members of this workspace can create its API keys.");
  }
  const requested = input.expiresInDays
    ? new Date(now.getTime() + input.expiresInDays * DAY_MS)
    : null;
  const generated = generateApiKey();
  const row = await db.transaction(async (tx) => {
    const cap = await issuerExpiry(tx, workspace, scope, now);
    const [inserted] = await tx
      .insert(apiKey)
      .values({
        createdBy: workspace.userId,
        // The membership the key acts through: once it ends, so does the key (see key-state).
        creatorMemberId,
        expiresAt: earliest(requested, cap),
        hash: generated.hash,
        issuedByConsentId: actor.type === "oauth" ? actor.id : null,
        issuedByKeyId: actor.type === "api_key" ? actor.id : null,
        // Copilot, AI fill or Web search too: only a person's own key names no issuer.
        issuedByName: actor.type === "user" ? null : actor.name,
        name: input.name,
        organizationId,
        prefix: generated.prefix,
        scopes: [scope],
      })
      .returning();
    return inserted;
  });
  const [created] = row ? await readKeys({ by: "id", id: row.id, organizationId }, now) : [];
  if (!created) {
    throw new Error("The API key could not be created.");
  }
  return { apiKey: created.apiKey, token: generated.token };
};

/** That covers keys issued through them: a key made with a key acts for the same person. */
export const revokeKeysMadeBy = async (
  executor: DbExecutor,
  organizationId: string,
  userId: string,
) => {
  await executor
    .update(apiKey)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(apiKey.organizationId, organizationId),
        eq(apiKey.createdBy, userId),
        isNull(apiKey.revokedAt),
      ),
    );
};

export const listApiKeys = async (workspace: WorkspaceContext): Promise<ApiKey[]> => {
  const keys = await readKeys(
    { by: "workspace", organizationId: workspace.organizationId },
    new Date(),
  );
  return keys.map((key) => key.apiKey);
};

const lineageOf = (seed: SQL) => sql`
  WITH RECURSIVE lineage AS (
    SELECT ${apiKey.id} AS id, ${apiKey.organizationId} AS organization_id FROM ${apiKey}
    WHERE ${seed}
    UNION
    SELECT child.id, child.organization_id FROM ${apiKey} AS child
    JOIN lineage ON child.issued_by_key_id = lineage.id
      AND child.organization_id = lineage.organization_id
  )`;

// A key being stored holds its parent (`issuerExpiry`, its foreign key), which the lock waits for.
// The update is a statement of its own, so it reads afresh and revokes a key stored meanwhile.
const revokeLineage = (executor: DbExecutor, seed: SQL) =>
  executor.transaction(async (tx) => {
    await tx.execute(sql`
      ${lineageOf(seed)}
      SELECT ${apiKey.id} FROM ${apiKey} WHERE ${apiKey.id} IN (SELECT id FROM lineage) FOR UPDATE
    `);
    await tx.execute(sql`
      ${lineageOf(seed)}
      UPDATE ${apiKey} SET revoked_at = coalesce(${apiKey.revokedAt}, now())
      WHERE ${apiKey.id} IN (SELECT id FROM lineage)
    `);
  });

export const revokeKeysIssuedThroughGrants = (
  executor: DbExecutor,
  consentIds: readonly string[],
) => revokeLineage(executor, inArray(apiKey.issuedByConsentId, consentIds));

export const revokeKeysBeyondGrants = async (executor: DbExecutor, userId: string) => {
  const issued = await executor
    .select({ granted: oauthConsent.scopes, id: apiKey.id, scopes: apiKey.scopes })
    .from(apiKey)
    .innerJoin(oauthConsent, eq(oauthConsent.id, apiKey.issuedByConsentId))
    .where(and(isNull(apiKey.revokedAt), eq(oauthConsent.userId, userId)));
  const beyond = issued.flatMap(({ granted, id, scopes }) => {
    const grant = highestScope(granted);
    const key = highestScope(scopes);
    return grant !== null && key !== null && scopeReaches(grant, key) ? [] : [id];
  });
  if (beyond.length > 0) {
    await revokeLineage(executor, inArray(apiKey.id, beyond));
  }
};

const KEY_NAMING = {
  describe: (key: ApiKey) => `${key.id} for ${key.prefix}, ${key.status}`,
  name: (key: ApiKey) => key.name,
  noun: "API keys",
};

/** By id, or by name when one live key (else one key that can't act) has it. */
const keyByRef = async (organizationId: string, ref: string, now: Date): Promise<ApiKey> => {
  if (isUuid(ref)) {
    return await keyById(organizationId, ref, now);
  }
  const keys = await readKeys({ by: "workspace", organizationId }, now);
  const all = keys.map((key) => key.apiKey);
  const live = all.filter((key) => isLiveKey(key.status));
  const found = pickByIdOrName(live, ref, KEY_NAMING) ?? pickByIdOrName(all, ref, KEY_NAMING);
  if (!found) {
    throw notFound(`No API key named "${ref}" in this workspace.`);
  }
  return found;
};

/** One that can't act again comes back as it is: revoking it would change nothing. */
export const revokeApiKey = async (workspace: WorkspaceContext, ref: string): Promise<ApiKey> => {
  const { organizationId } = workspace;
  const now = new Date();
  const target = await keyByRef(organizationId, ref, now);
  if (!isLiveKey(target.status)) {
    return target;
  }
  await revokeLineage(
    db,
    sql`${apiKey.organizationId} = ${organizationId} AND ${apiKey.id} = ${target.id}::uuid`,
  );
  return await keyById(organizationId, target.id, now);
};
