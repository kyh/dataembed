/**
 * Managing workspace API keys (the credential side lives in `api-key-auth.ts`). Owners and admins
 * create, list and revoke keys (the procedures' access); people signed in, the copilot, and keys
 * and connected apps holding the admin scope alike. A key's token is returned once, at
 * creation; only its sha256 and a display prefix are stored, and the DTO never carries the hash.
 *
 * No key is more than what made it:
 * - a key's scope is within its creator's role's ceiling (`roleCeiling`);
 * - a key made by an agent — with a key, or through a connected app's grant — gets a scope no
 *   higher than that credential's, and is revoked with it (`issued_by_key_id` /
 *   `issued_by_consent_id`, revoked in the same statement, through every generation); a key made
 *   with a key also expires no later than it (a grant has no expiry: its revocation covers the
 *   keys);
 * - narrowing a grant on the consent page revokes the keys made through it whose scope is above
 *   it now (`revokeKeysBeyondGrants`).
 */
import type { Scope } from "@repo/contract/access";
import { highestScope, scopeReaches } from "@repo/contract/access";
import { isUuid } from "@repo/contract/crm/ref-schema";
import type { ApiKey, CreateApiKeyInput } from "@repo/contract/ai/ai-schema";
import type { SQL } from "@repo/db";
import { and, count, desc, eq, inArray, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { oauthConsent, user } from "@repo/db/drizzle-schema-auth";

import type { DbExecutor } from "../crm/db-executor";
import { badRequest, forbidden, notFound } from "../crm/errors";
import { membershipIdOf } from "../workspace/membership";
import { grantRefusal, scopeName } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { hasScope } from "../workspace/workspace-context";
import { generateApiKey } from "./api-key-auth";

/** Unrevoked keys a workspace may hold at once. */
const MAX_ACTIVE_KEYS = 50;
const DAY_MS = 86_400_000;

type ApiKeyRow = typeof apiKey.$inferSelect;

const toApiKey = (row: ApiKeyRow, createdByName: string | null): ApiKey => ({
  createdAt: row.createdAt.toISOString(),
  createdByName,
  expiresAt: row.expiresAt?.toISOString() ?? null,
  id: row.id,
  issuedByName: row.issuedByName,
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  name: row.name,
  prefix: row.prefix,
  revokedAt: row.revokedAt?.toISOString() ?? null,
  scope: highestScope(row.scopes),
});

/** Keys matching `where`, with their creator's name. */
const keysWithCreator = (where: SQL | undefined) =>
  db
    .select({ createdByName: user.name, key: apiKey })
    .from(apiKey)
    .leftJoin(user, eq(user.id, apiKey.createdBy))
    .where(where);

/**
 * FORBIDDEN unless the acted-for person may grant the scope asked for (it is within their role's
 * ceiling), and a credential making the key holds it itself.
 */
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

/** What a new key is issued through, recorded on it as its lineage. */
interface Lineage {
  /** No later than the issuing key's expiry; null when nothing caps it. */
  expiresAt: (requested: Date | null) => Date | null;
  issuedByConsentId: string | null;
  issuedByKeyId: string | null;
  issuedByName: string | null;
}

/** The earlier of two expiries (null: never). */
const earliest = (a: Date | null, b: Date | null) => {
  if (a === null) {
    return b;
  }
  return b === null || a <= b ? a : b;
};

/**
 * The credential a new key is issued through: the calling key, or the connected app's grant the
 * call comes through. A person (signed in, or through the copilot) issues keys of their own.
 *
 * A grant is read as it is now and held (`FOR SHARE`) until the key is stored, so a consent that
 * narrows it meanwhile either waits for the key, which its revocation then covers
 * (`revokeKeysBeyondGrants`), or is what this reads.
 */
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

/**
 * Creates a key for the acted-for person with the given scope (see the module comment for what
 * it may get); the token is in the response and nowhere else.
 */
export const createApiKey = async (
  workspace: WorkspaceContext,
  input: CreateApiKeyInput,
): Promise<{ apiKey: ApiKey; token: string }> => {
  const { organizationId } = workspace;
  const { scope } = input;
  assertGrantable(workspace, scope);
  const [[active], creatorMemberId] = await Promise.all([
    db
      .select({ total: count() })
      .from(apiKey)
      .where(and(eq(apiKey.organizationId, organizationId), isNull(apiKey.revokedAt))),
    workspace.userId ? membershipIdOf(organizationId, workspace.userId) : null,
  ]);
  if ((active?.total ?? 0) >= MAX_ACTIVE_KEYS) {
    throw badRequest(`A workspace can have at most ${MAX_ACTIVE_KEYS} API keys. Revoke one first.`);
  }
  if (creatorMemberId === null) {
    throw forbidden("Only members of this workspace can create its API keys.");
  }
  const requested = input.expiresInDays
    ? new Date(Date.now() + input.expiresInDays * DAY_MS)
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
  const [created] = row
    ? await keysWithCreator(and(eq(apiKey.organizationId, organizationId), eq(apiKey.id, row.id)))
    : [];
  if (!created) {
    throw new Error("The API key could not be created.");
  }
  return { apiKey: toApiKey(created.key, created.createdByName), token: generated.token };
};

/**
 * Revokes every key `userId` made in the workspace (their membership ended), at once. That covers
 * the keys issued through them: a key made with a key acts for the same person.
 */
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

/** The workspace's keys, newest first, revoked ones included. */
export const listApiKeys = async (workspace: WorkspaceContext): Promise<ApiKey[]> => {
  const rows = await keysWithCreator(eq(apiKey.organizationId, workspace.organizationId)).orderBy(
    desc(apiKey.createdAt),
    desc(apiKey.id),
  );
  return rows.map((row) => toApiKey(row.key, row.createdByName));
};

/**
 * Revokes the keys `seed` selects with every key issued through them, through every generation,
 * in one statement; keys already revoked keep their time.
 */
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

/**
 * Revokes every key issued through the connected apps' grants `consentIds` (an agent made them
 * through the app), with the keys issued through those: the grants are being revoked.
 */
export const revokeKeysIssuedThroughGrants = async (
  executor: DbExecutor,
  consentIds: readonly string[],
) => {
  if (consentIds.length > 0) {
    await revokeLineage(executor, inArray(apiKey.issuedByConsentId, consentIds));
  }
};

/**
 * Revokes the keys issued through `userId`'s grants whose scope is above their grant's now (the
 * person narrowed it on the consent page), with every key issued through those: no key keeps more
 * than the grant it came through.
 */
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

/**
 * The id of the key `ref` names: its id, or its name (case-insensitively) when one unrevoked key
 * has it (or, with none, one revoked key). NOT_FOUND, or BAD_REQUEST with the ids of the keys
 * that share the name.
 */
const keyIdOf = async (organizationId: string, ref: string) => {
  if (isUuid(ref)) {
    return ref;
  }
  const named = await db
    .select({ id: apiKey.id, prefix: apiKey.prefix, revokedAt: apiKey.revokedAt })
    .from(apiKey)
    .where(
      and(eq(apiKey.organizationId, organizationId), sql`lower(${apiKey.name}) = lower(${ref})`),
    );
  const active = named.filter((key) => key.revokedAt === null);
  const candidates = active.length > 0 ? active : named;
  const [only] = candidates;
  if (only && candidates.length === 1) {
    return only.id;
  }
  if (candidates.length === 0) {
    throw notFound(`No API key named "${ref}" in this workspace.`);
  }
  throw badRequest(
    `${candidates.length} API keys are named "${ref}": name it by id (${candidates.map((key) => `${key.id} for ${key.prefix}`).join(", ")}).`,
  );
};

/**
 * Revokes a key at once — named by id, or by name (`keyIdOf`) — with every key issued through
 * it, through every generation, in one statement; revoking again changes nothing.
 */
export const revokeApiKey = async (workspace: WorkspaceContext, ref: string): Promise<ApiKey> => {
  const { organizationId } = workspace;
  const id = await keyIdOf(organizationId, ref);
  await revokeLineage(
    db,
    sql`${apiKey.organizationId} = ${organizationId} AND ${apiKey.id} = ${id}::uuid`,
  );
  const [row] = await keysWithCreator(
    and(eq(apiKey.organizationId, organizationId), eq(apiKey.id, id)),
  );
  if (!row) {
    throw notFound("No such API key in this workspace.");
  }
  return toApiKey(row.key, row.createdByName);
};
