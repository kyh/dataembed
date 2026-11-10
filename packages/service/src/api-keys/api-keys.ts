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
import { membershipIdOf } from "../workspace/membership";
import { grantRefusal, scopeName } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { hasScope } from "../workspace/workspace-context";
import { generateApiKey } from "./api-key-auth";
import type { StatedKey } from "./key-state";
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
  return found;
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

interface Lineage {
  expiresAt: (requested: Date | null) => Date | null;
  issuedByConsentId: string | null;
  issuedByKeyId: string | null;
  issuedByName: string | null;
}

const earliest = (a: Date | null, b: Date | null) => {
  if (a === null) {
    return b;
  }
  return b === null || a <= b ? a : b;
};

// The grant is held (`FOR SHARE`) until the key is stored, so a consent narrowing it meanwhile
// either waits and then revokes the key, or is what this reads.
const lineageOf = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  scope: Scope,
): Promise<Lineage> => {
  const { actor, organizationId } = workspace;
  switch (actor.type) {
    case "api_key": {
      const [parent] = await executor
        .select({ expiresAt: apiKey.expiresAt, id: apiKey.id })
        .from(apiKey)
        .where(and(eq(apiKey.organizationId, organizationId), eq(apiKey.id, actor.id)));
      if (!parent) {
        throw forbidden("This key can't make keys: it no longer exists.");
      }
      return {
        expiresAt: (requested) => earliest(requested, parent.expiresAt),
        issuedByConsentId: null,
        issuedByKeyId: parent.id,
        issuedByName: actor.name,
      };
    }
    case "oauth": {
      const [grant] = await executor
        .select({ id: oauthConsent.id, scopes: oauthConsent.scopes })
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
      return {
        expiresAt: (requested) => requested,
        issuedByConsentId: grant.id,
        issuedByKeyId: null,
        issuedByName: actor.name,
      };
    }
    case "agent":
    case "user": {
      return {
        expiresAt: (requested) => requested,
        issuedByConsentId: null,
        issuedByKeyId: null,
        issuedByName: null,
      };
    }
    case "plugin":
    case "system": {
      throw forbidden("Only a person, or an agent acting for one, can create API keys.");
    }
    default: {
      throw actor.type satisfies never;
    }
  }
};

export const createApiKey = async (
  workspace: WorkspaceContext,
  input: CreateApiKeyInput,
): Promise<{ apiKey: ApiKey; token: string }> => {
  const { organizationId } = workspace;
  const { scope } = input;
  assertGrantable(workspace, scope);
  const now = new Date();
  const [keys, creatorMemberId] = await Promise.all([
    readKeys({ by: "workspace", organizationId }, now),
    workspace.userId ? membershipIdOf(organizationId, workspace.userId) : null,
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
    const lineage = await lineageOf(tx, workspace, scope);
    const [inserted] = await tx
      .insert(apiKey)
      .values({
        createdBy: workspace.userId,
        // The membership the key acts through: once it ends, so does the key (see api-key-auth).
        creatorMemberId,
        expiresAt: lineage.expiresAt(requested),
        hash: generated.hash,
        issuedByConsentId: lineage.issuedByConsentId,
        issuedByKeyId: lineage.issuedByKeyId,
        issuedByName: lineage.issuedByName,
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

const revokeLineage = async (executor: DbExecutor, seed: SQL) => {
  await executor.execute(sql`
    WITH RECURSIVE lineage AS (
      SELECT ${apiKey.id} AS id, ${apiKey.organizationId} AS organization_id FROM ${apiKey}
      WHERE ${seed}
      UNION
      SELECT child.id, child.organization_id FROM ${apiKey} AS child
      JOIN lineage ON child.issued_by_key_id = lineage.id
        AND child.organization_id = lineage.organization_id
    )
    UPDATE ${apiKey} SET revoked_at = coalesce(${apiKey.revokedAt}, now())
    WHERE ${apiKey.id} IN (SELECT id FROM lineage)
  `);
};

export const revokeKeysIssuedThroughGrants = async (
  executor: DbExecutor,
  consentIds: readonly string[],
) => {
  if (consentIds.length > 0) {
    await revokeLineage(executor, inArray(apiKey.issuedByConsentId, consentIds));
  }
};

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

/** By id, or by name when one live key (else one key that can't act) has it, case-insensitively. */
const keyByRef = async (organizationId: string, ref: string, now: Date): Promise<StatedKey> => {
  if (isUuid(ref)) {
    return await keyById(organizationId, ref, now);
  }
  const named = await readKeys({ by: "name", name: ref, organizationId }, now);
  const live = named.filter(({ state }) => isLiveKey(state.status));
  const candidates = live.length > 0 ? live : named;
  const [only] = candidates;
  if (only && candidates.length === 1) {
    return only;
  }
  if (candidates.length === 0) {
    throw notFound(`No API key named "${ref}" in this workspace.`);
  }
  const listed = candidates.map(({ apiKey: key }) => `${key.id} for ${key.prefix}, ${key.status}`);
  throw badRequest(
    `${candidates.length} API keys are named "${ref}": name it by id (${listed.join("; ")}).`,
  );
};

/** One that can't act again comes back as it is: revoking it would change nothing. */
export const revokeApiKey = async (workspace: WorkspaceContext, ref: string): Promise<ApiKey> => {
  const { organizationId } = workspace;
  const now = new Date();
  const target = await keyByRef(organizationId, ref, now);
  if (!isLiveKey(target.state.status)) {
    return target.apiKey;
  }
  await revokeLineage(
    db,
    sql`${apiKey.organizationId} = ${organizationId} AND ${apiKey.id} = ${target.key.id}::uuid`,
  );
  const revoked = await keyById(organizationId, target.key.id, now);
  return revoked.apiKey;
};
