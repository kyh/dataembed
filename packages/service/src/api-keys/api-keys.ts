/**
 * Managing workspace API keys (the credential side lives in `api-key-auth.ts`). Owners and admins
 * create, list and revoke keys (the procedures' access); people signed in, the copilot, and keys
 * and connected apps holding `credentials:manage` alike. A key's token is returned once, at
 * creation; only its sha256 and a display prefix are stored, and the DTO never carries the hash.
 *
 * No key is more than what made it:
 * - a scope reaches a key only from a person whose role reaches the scope's grant role;
 * - a key made by an agent — with a key, or through a connected app's grant — gets only scopes
 *   that credential holds, and is revoked with it (`issued_by_key_id` / `issued_by_consent_id`,
 *   revoked in the same statement, through every generation); a key made with a key also expires
 *   no later than it (a grant has no expiry: its revocation covers the keys);
 * - narrowing a grant on the consent page revokes the keys made through it that hold a scope it
 *   no longer has (`revokeKeysBeyondGrants`).
 */
import type { Scope } from "@repo/contract/access";
import { roleReaches, SCOPE_IDS, scopeInfo } from "@repo/contract/access";
import type { ApiKey, CreateApiKeyInput } from "@repo/contract/ai/ai-schema";
import type { SQL } from "@repo/db";
import { and, count, desc, eq, inArray, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { oauthConsent, user } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import type { DbExecutor } from "../crm/db-executor";
import { badRequest, forbidden, notFound } from "../crm/errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { generateApiKey } from "./api-key-auth";

/** Unrevoked keys a workspace may hold at once. */
const MAX_ACTIVE_KEYS = 50;
const DAY_MS = 86_400_000;

const isScope = (scope: string): scope is Scope => SCOPE_IDS.some((known) => known === scope);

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
  scopes: row.scopes.filter(isScope),
});

/** Keys matching `where`, with their creator's name. */
const keysWithCreator = (where: SQL | undefined) =>
  db
    .select({ createdByName: user.name, key: apiKey })
    .from(apiKey)
    .leftJoin(user, eq(user.id, apiKey.createdBy))
    .where(where);

const listed = (scopes: readonly Scope[]) =>
  scopes.map((scope) => `${scopeInfo(scope).label} (${scope})`).join(", ");

/**
 * FORBIDDEN unless the acted-for person may grant every scope asked for (their role reaches each
 * scope's grant role), and a credential making the key holds them all itself.
 */
const assertGrantable = (workspace: WorkspaceContext, scopes: readonly Scope[]) => {
  const { role } = workspace;
  const aboveRole = scopes.filter(
    (scope) => role === null || !roleReaches(role, scopeInfo(scope).grantRole),
  );
  if (aboveRole.length > 0) {
    const ownerOnly = aboveRole.every((scope) => scopeInfo(scope).grantRole === "owner");
    throw forbidden(
      `${ownerOnly ? "Only an owner" : "Only owners and admins"} can grant ${listed(aboveRole)}.`,
    );
  }
  if (workspace.scopes !== "all") {
    const held = workspace.scopes;
    const missing = scopes.filter((scope) => !held.includes(scope));
    if (missing.length > 0) {
      const credential = workspace.actor.type === "oauth" ? "connection" : "key";
      throw forbidden(
        `This ${credential} doesn't have ${listed(missing)}, so a key it makes can't have them either.`,
      );
    }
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
  scopes: readonly Scope[],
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
      const missing = scopes.filter((scope) => !grant.scopes.includes(scope));
      if (missing.length > 0) {
        throw forbidden(
          `This connection doesn't have ${listed(missing)} any more, so a key it makes can't have them either.`,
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
 * Creates a key for the acted-for person with the given scopes (see the module comment for what
 * it may get); the token is in the response and nowhere else.
 */
export const createApiKey = async (
  workspace: WorkspaceContext,
  input: CreateApiKeyInput,
): Promise<{ apiKey: ApiKey; token: string }> => {
  const { organizationId } = workspace;
  // In the contract's order, once each.
  const scopes = SCOPE_IDS.filter((scope) => input.scopes.includes(scope));
  assertGrantable(workspace, scopes);
  const [active] = await db
    .select({ total: count() })
    .from(apiKey)
    .where(and(eq(apiKey.organizationId, organizationId), isNull(apiKey.revokedAt)));
  if ((active?.total ?? 0) >= MAX_ACTIVE_KEYS) {
    throw badRequest(`A workspace can have at most ${MAX_ACTIVE_KEYS} API keys. Revoke one first.`);
  }
  const creator = workspace.userId
    ? await db.query.member.findFirst({
        columns: { id: true },
        where: { organizationId, userId: workspace.userId },
      })
    : undefined;
  if (!creator) {
    throw forbidden("Only members of this workspace can create its API keys.");
  }
  const requested = input.expiresInDays
    ? new Date(Date.now() + input.expiresInDays * DAY_MS)
    : null;
  const generated = generateApiKey();
  const row = await db.transaction(async (tx) => {
    const lineage = await lineageOf(tx, workspace, scopes);
    const [inserted] = await tx
      .insert(apiKey)
      .values({
        createdBy: workspace.userId,
        // The membership the key acts through: once it ends, so does the key (see api-key-auth).
        creatorMemberId: creator.id,
        expiresAt: lineage.expiresAt(requested),
        hash: generated.hash,
        issuedByConsentId: lineage.issuedByConsentId,
        issuedByKeyId: lineage.issuedByKeyId,
        issuedByName: lineage.issuedByName,
        name: input.name,
        organizationId,
        prefix: generated.prefix,
        scopes,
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
    await revokeLineage(executor, inArray(apiKey.issuedByConsentId, [...consentIds]));
  }
};

/**
 * Revokes the keys issued through `userId`'s grants that hold a scope their grant no longer has
 * (the person narrowed it on the consent page), with every key issued through those: no key
 * keeps more than the grant it came through.
 */
export const revokeKeysBeyondGrants = async (executor: DbExecutor, userId: string) => {
  await revokeLineage(
    executor,
    sql`${apiKey.revokedAt} IS NULL AND EXISTS (
      SELECT 1 FROM ${oauthConsent}
      WHERE ${oauthConsent.id} = ${apiKey.issuedByConsentId}
        AND ${oauthConsent.userId} = ${userId}
        AND NOT (${apiKey.scopes} <@ ${oauthConsent.scopes})
    )`,
  );
};

const isUuid = (text: string) => z.uuid().safeParse(text).success;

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
