import type { Scope } from "@repo/contract/access";
import { highestScope, scopeReaches } from "@repo/contract/access";
import type { ApiKey, CreateApiKeyInput } from "@repo/contract/api-key/api-key-schema";
import type { SQL } from "@repo/db";
import { and, eq, inArray, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKeyIssuances } from "@repo/db/drizzle-schema";
import { apiKeys, connectedApps } from "@repo/db/drizzle-schema-auth";

import type { DbExecutor } from "@repo/db/drizzle-client";
import { badRequest, forbidden, notFound } from "../errors";
import { pickByIdOrName } from "../names";
import { membershipIdOf } from "../workspace/membership";
import { grantRefusal, hasScope, scopeName } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceApiKey } from "../auth/api-key-plugin";
import { readKeys } from "./key-state";

const MAX_ACTIVE_KEYS = 50;
const DAY_SECONDS = 86_400;

const keyById = async (workspaceId: string, id: string, now: Date) => {
  const [found] = await readKeys({ by: "id", id, workspaceId }, now);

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
    const credential = workspace.actor.kind === "connected_app" ? "connection" : "key";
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
  const { actor, workspaceId } = workspace;
  const { kind } = actor;

  switch (kind) {
    case "api_key": {
      const [parent] = await executor
        .select({ expiresAt: apiKeys.expiresAt, revokedAt: apiKeyIssuances.revokedAt })
        .from(apiKeyIssuances)
        .innerJoin(
          apiKeys,
          and(
            eq(apiKeys.workspaceId, apiKeyIssuances.workspaceId),
            eq(apiKeys.id, apiKeyIssuances.apiKeyId),
          ),
        )
        .where(
          and(eq(apiKeyIssuances.workspaceId, workspaceId), eq(apiKeyIssuances.apiKeyId, actor.id)),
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

    case "connected_app": {
      const [grant] = await executor
        .select({ scopes: connectedApps.scopes })
        .from(connectedApps)
        .where(and(eq(connectedApps.id, actor.id), eq(connectedApps.workspaceId, workspaceId)))
        .for("share");

      if (!grant) {
        throw forbidden("This connected app can't make keys: it was revoked.");
      }

      const granted = highestScope(grant.scopes);

      if (granted === null || !scopeReaches(granted, scope)) {
        throw forbidden(
          `This connected app doesn't have ${scopeName(scope)} any more, so a key it makes can't have it either.`,
        );
      }

      return null;
    }

    case "agent_session":
    case "user": {
      return null;
    }

    default: {
      throw kind satisfies never;
    }
  }
};

export const createApiKey = async (workspace: WorkspaceContext, input: CreateApiKeyInput) => {
  const { actor, workspaceId, userId } = workspace;
  const { scope } = input;
  assertGrantable(workspace, scope);
  const now = new Date();

  const [keys, createdByMemberId] = await Promise.all([
    readKeys({ by: "workspace", workspaceId }, now),
    membershipIdOf(workspaceId, userId),
  ]);

  if (keys.filter(({ state }) => state.status === "active").length >= MAX_ACTIVE_KEYS) {
    throw badRequest(
      `A workspace can have at most ${MAX_ACTIVE_KEYS} active API keys. Revoke one first.`,
    );
  }

  if (createdByMemberId === null) {
    throw forbidden("Only members of this workspace can create its API keys.");
  }

  const created = await createWorkspaceApiKey({
    expiresIn: input.expiresInDays ? input.expiresInDays * DAY_SECONDS : null,
    name: input.name,
    userId,
    workspaceId,
  });

  try {
    await db.transaction(async (tx) => {
      const cap = await issuerExpiry(tx, workspace, scope, now);
      await tx.insert(apiKeyIssuances).values({
        apiKeyId: created.id,
        createdByUserId: userId,
        createdByMemberId,
        issuedByConnectedAppId: actor.kind === "connected_app" ? actor.id : null,
        issuedByApiKeyId: actor.kind === "api_key" ? actor.id : null,
        issuedByName: actor.kind === "user" ? null : actor.name,
        scope,
        workspaceId,
      });

      if (cap !== null && (created.expiresAt === null || cap < created.expiresAt)) {
        await tx.update(apiKeys).set({ expiresAt: cap }).where(eq(apiKeys.id, created.id));
      }
    });
  } catch (error) {
    await db.delete(apiKeys).where(eq(apiKeys.id, created.id));
    throw error;
  }

  return { apiKey: await keyById(workspaceId, created.id, now), token: created.key };
};

export const listApiKeys = async (workspace: WorkspaceContext) => {
  const keys = await readKeys({ by: "workspace", workspaceId: workspace.workspaceId }, new Date());

  return keys.map((key) => key.apiKey);
};

const lineageOf = (seed: SQL) => sql`
  WITH RECURSIVE lineage AS (
    SELECT ${apiKeyIssuances.apiKeyId} AS id, ${apiKeyIssuances.workspaceId} AS workspace_id
    FROM ${apiKeyIssuances}
    WHERE ${seed}
    UNION
    SELECT ${apiKeyIssuances.apiKeyId}, ${apiKeyIssuances.workspaceId} FROM ${apiKeyIssuances}
    JOIN lineage ON ${apiKeyIssuances.issuedByApiKeyId} = lineage.id
      AND ${apiKeyIssuances.workspaceId} = lineage.workspace_id
  )`;

const revokeLineage = (executor: DbExecutor, seed: SQL) =>
  executor.transaction(async (tx) => {
    await tx.execute(sql`
      ${lineageOf(seed)}
      SELECT ${apiKeyIssuances.apiKeyId} FROM ${apiKeyIssuances}
      JOIN ${apiKeys} ON ${apiKeys.id} = ${apiKeyIssuances.apiKeyId}
      WHERE ${apiKeyIssuances.apiKeyId} IN (SELECT id FROM lineage) FOR UPDATE
    `);
    await tx.execute(sql`
      ${lineageOf(seed)}, revoked AS (
        UPDATE ${apiKeyIssuances}
        SET ${sql.identifier(apiKeyIssuances.revokedAt.name)} = now(),
          ${sql.identifier(apiKeyIssuances.updatedAt.name)} = now()
        WHERE ${apiKeyIssuances.apiKeyId} IN (SELECT id FROM lineage)
          AND ${apiKeyIssuances.revokedAt} IS NULL
        RETURNING ${apiKeyIssuances.apiKeyId} AS id
      )
      UPDATE ${apiKeys} SET ${sql.identifier(apiKeys.enabled.name)} = false
      WHERE ${apiKeys.id} IN (SELECT id FROM revoked)
    `);
  });

/** That covers keys issued through them: a key made with a key acts for the same person. */
export const revokeKeysMadeBy = (executor: DbExecutor, workspaceId: string, userId: string) =>
  revokeLineage(
    executor,
    sql`${apiKeyIssuances.workspaceId} = ${workspaceId} AND ${apiKeyIssuances.createdByUserId} = ${userId}`,
  );

export const revokeKeysIssuedThroughConnectedApps = (
  executor: DbExecutor,
  connectedAppIds: readonly string[],
) => revokeLineage(executor, inArray(apiKeyIssuances.issuedByConnectedAppId, connectedAppIds));

export const revokeKeysBeyondGrants = async (executor: DbExecutor, userId: string) => {
  const issued = await executor
    .select({
      granted: connectedApps.scopes,
      id: apiKeyIssuances.apiKeyId,
      scope: apiKeyIssuances.scope,
    })
    .from(apiKeyIssuances)
    .innerJoin(connectedApps, eq(connectedApps.id, apiKeyIssuances.issuedByConnectedAppId))
    .where(and(isNull(apiKeyIssuances.revokedAt), eq(connectedApps.userId, userId)));

  const beyond = issued.flatMap(({ granted, id, scope }) => {
    const grant = highestScope(granted);

    return grant !== null && scopeReaches(grant, scope) ? [] : [id];
  });

  if (beyond.length > 0) {
    await revokeLineage(executor, inArray(apiKeyIssuances.apiKeyId, beyond));
  }
};

const KEY_NAMING = {
  describe: (key: ApiKey) => `${key.id} for ${key.prefix}, ${key.status}`,
  name: (key: ApiKey) => key.name,
  noun: "API keys",
};

const keyByRef = async (workspaceId: string, ref: string, now: Date) => {
  const keys = await readKeys({ by: "workspace", workspaceId }, now);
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
  const { workspaceId } = workspace;
  const now = new Date();
  const target = await keyByRef(workspaceId, ref, now);

  if (target.status !== "active") {
    return target;
  }

  await revokeLineage(
    db,
    sql`${apiKeyIssuances.workspaceId} = ${workspaceId} AND ${apiKeyIssuances.apiKeyId} = ${target.id}`,
  );

  return await keyById(workspaceId, target.id, now);
};
