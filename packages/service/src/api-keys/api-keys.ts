import type { Scope } from "@repo/contract/access";
import { highestScope, scopeReaches } from "@repo/contract/access";
import type { ApiKey, CreateApiKeyInput } from "@repo/contract/ai/ai-schema";
import type { SQL } from "@repo/db";
import { and, eq, inArray, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKeyIssuer } from "@repo/db/drizzle-schema";
import { apikey, oauthConsent } from "@repo/db/drizzle-schema-auth";

import type { DbExecutor } from "../crm/db-executor";
import { badRequest, forbidden, notFound } from "../crm/errors";
import { pickByIdOrName } from "../crm/names";
import { membershipIdOf } from "../workspace/membership";
import { grantRefusal, hasScope, scopeName } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { apiKeyAuth } from "../auth/api-keys";
import { readKeys } from "./key-state";

const MAX_ACTIVE_KEYS = 50;
const DAY_SECONDS = 86_400;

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

const issuerExpiry = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  scope: Scope,
  now: Date,
) => {
  const { actor, organizationId } = workspace;
  const { type } = actor;

  switch (type) {
    case "api_key": {
      const [parent] = await executor
        .select({ expiresAt: apikey.expiresAt, revokedAt: apiKeyIssuer.revokedAt })
        .from(apiKeyIssuer)
        .innerJoin(
          apikey,
          and(
            eq(apikey.referenceId, apiKeyIssuer.organizationId),
            eq(apikey.id, apiKeyIssuer.keyId),
          ),
        )
        .where(
          and(eq(apiKeyIssuer.organizationId, organizationId), eq(apiKeyIssuer.keyId, actor.id)),
        )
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

export const createApiKey = async (workspace: WorkspaceContext, input: CreateApiKeyInput) => {
  const { actor, organizationId, userId } = workspace;
  const { scope } = input;
  assertGrantable(workspace, scope);
  const now = new Date();

  const [keys, creatorMemberId] = await Promise.all([
    readKeys({ by: "workspace", organizationId }, now),
    membershipIdOf(organizationId, userId),
  ]);

  if (keys.filter(({ state }) => state.status === "active").length >= MAX_ACTIVE_KEYS) {
    throw badRequest(
      `A workspace can have at most ${MAX_ACTIVE_KEYS} active API keys. Revoke one first.`,
    );
  }

  if (creatorMemberId === null) {
    throw forbidden("Only members of this workspace can create its API keys.");
  }

  const created = await apiKeyAuth().api.createApiKey({
    body: {
      expiresIn: input.expiresInDays ? input.expiresInDays * DAY_SECONDS : null,
      name: input.name,
      organizationId,
      userId,
    },
  });

  try {
    await db.transaction(async (tx) => {
      const cap = await issuerExpiry(tx, workspace, scope, now);
      await tx.insert(apiKeyIssuer).values({
        createdBy: userId,
        creatorMemberId,
        issuedByConsentId: actor.type === "oauth" ? actor.id : null,
        issuedByKeyId: actor.type === "api_key" ? actor.id : null,
        issuedByName: actor.type === "user" ? null : actor.name,
        keyId: created.id,
        organizationId,
        scope,
      });

      if (cap !== null && (created.expiresAt === null || cap < created.expiresAt)) {
        await tx.update(apikey).set({ expiresAt: cap }).where(eq(apikey.id, created.id));
      }
    });
  } catch (error) {
    await db.delete(apikey).where(eq(apikey.id, created.id));
    throw error;
  }

  return { apiKey: await keyById(organizationId, created.id, now), token: created.key };
};

export const listApiKeys = async (workspace: WorkspaceContext) => {
  const keys = await readKeys(
    { by: "workspace", organizationId: workspace.organizationId },
    new Date(),
  );

  return keys.map((key) => key.apiKey);
};

const lineageOf = (seed: SQL) => sql`
  WITH RECURSIVE lineage AS (
    SELECT ${apiKeyIssuer.keyId} AS id, ${apiKeyIssuer.organizationId} AS organization_id
    FROM ${apiKeyIssuer}
    WHERE ${seed}
    UNION
    SELECT ${apiKeyIssuer.keyId}, ${apiKeyIssuer.organizationId} FROM ${apiKeyIssuer}
    JOIN lineage ON ${apiKeyIssuer.issuedByKeyId} = lineage.id
      AND ${apiKeyIssuer.organizationId} = lineage.organization_id
  )`;

const revokeLineage = (executor: DbExecutor, seed: SQL) =>
  executor.transaction(async (tx) => {
    await tx.execute(sql`
      ${lineageOf(seed)}
      SELECT ${apiKeyIssuer.keyId} FROM ${apiKeyIssuer}
      JOIN ${apikey} ON ${apikey.id} = ${apiKeyIssuer.keyId}
      WHERE ${apiKeyIssuer.keyId} IN (SELECT id FROM lineage) FOR UPDATE
    `);
    await tx.execute(sql`
      ${lineageOf(seed)}, revoked AS (
        UPDATE ${apiKeyIssuer}
        SET ${sql.identifier(apiKeyIssuer.revokedAt.name)} = coalesce(${apiKeyIssuer.revokedAt}, now())
        WHERE ${apiKeyIssuer.keyId} IN (SELECT id FROM lineage)
        RETURNING ${apiKeyIssuer.keyId} AS id
      )
      UPDATE ${apikey} SET ${sql.identifier(apikey.enabled.name)} = false
      WHERE ${apikey.id} IN (SELECT id FROM revoked)
    `);
  });

/** That covers keys issued through them: a key made with a key acts for the same person. */
export const revokeKeysMadeBy = (executor: DbExecutor, organizationId: string, userId: string) =>
  revokeLineage(
    executor,
    sql`${apiKeyIssuer.organizationId} = ${organizationId} AND ${apiKeyIssuer.createdBy} = ${userId}`,
  );

export const revokeKeysIssuedThroughGrants = (
  executor: DbExecutor,
  consentIds: readonly string[],
) => revokeLineage(executor, inArray(apiKeyIssuer.issuedByConsentId, consentIds));

export const revokeKeysBeyondGrants = async (executor: DbExecutor, userId: string) => {
  const issued = await executor
    .select({ granted: oauthConsent.scopes, id: apiKeyIssuer.keyId, scope: apiKeyIssuer.scope })
    .from(apiKeyIssuer)
    .innerJoin(oauthConsent, eq(oauthConsent.id, apiKeyIssuer.issuedByConsentId))
    .where(and(isNull(apiKeyIssuer.revokedAt), eq(oauthConsent.userId, userId)));

  const beyond = issued.flatMap(({ granted, id, scope }) => {
    const grant = highestScope(granted);

    return grant !== null && scopeReaches(grant, scope) ? [] : [id];
  });

  if (beyond.length > 0) {
    await revokeLineage(executor, inArray(apiKeyIssuer.keyId, beyond));
  }
};

const KEY_NAMING = {
  describe: (key: ApiKey) => `${key.id} for ${key.prefix}, ${key.status}`,
  name: (key: ApiKey) => key.name,
  noun: "API keys",
};

const keyByRef = async (organizationId: string, ref: string, now: Date) => {
  const keys = await readKeys({ by: "workspace", organizationId }, now);
  const all = keys.map((key) => key.apiKey);
  const active = all.filter((key) => key.status === "active");

  const found =
    all.find((key) => key.id === ref) ??
    pickByIdOrName(active, ref, KEY_NAMING) ??
    pickByIdOrName(all, ref, KEY_NAMING);

  if (!found) {
    throw notFound(`No API key named "${ref}" in this workspace.`);
  }

  return found;
};

/** One that can't act again comes back as it is: revoking it would change nothing. */
export const revokeApiKey = async (workspace: WorkspaceContext, ref: string) => {
  const { organizationId } = workspace;
  const now = new Date();
  const target = await keyByRef(organizationId, ref, now);

  if (target.status !== "active") {
    return target;
  }

  await revokeLineage(
    db,
    sql`${apiKeyIssuer.organizationId} = ${organizationId} AND ${apiKeyIssuer.keyId} = ${target.id}`,
  );

  return await keyById(organizationId, target.id, now);
};
