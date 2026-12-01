import type { Scope } from "@repo/contract/access";
import { highestScope, scopeReaches } from "@repo/contract/access";
import type { ApiKey, CreateApiKeyInput } from "@repo/contract/api-key/api-key-schema";
import type { SQL } from "@repo/db";
import { and, eq, inArray, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { apiKeyIssuances } from "@repo/db/drizzle-schema";
import { apiKeys, connectedApps } from "@repo/db/drizzle-schema-auth";

import { createWorkspaceApiKey } from "../auth/api-key-plugin.ts";
import { badRequest, forbidden, notFound } from "../errors.ts";
import { pickByIdOrName } from "../names.ts";
import { membershipIdOf } from "../workspace/membership.ts";
import { grantRefusal, hasScope, scopeName } from "../workspace/procedure-access.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { readKeys } from "./key-state.ts";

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
      const exhaustive: never = kind;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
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
    expiresIn:
      input.expiresInDays !== undefined && input.expiresInDays !== 0
        ? input.expiresInDays * DAY_SECONDS
        : null,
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

const lineageOf = (seed: SQL) => sql`(
  WITH RECURSIVE lineage AS (
    SELECT ${apiKeyIssuances.apiKeyId} AS id, ${apiKeyIssuances.workspaceId} AS workspace_id
    FROM ${apiKeyIssuances}
    WHERE ${seed}
    UNION
    SELECT ${apiKeyIssuances.apiKeyId}, ${apiKeyIssuances.workspaceId} FROM ${apiKeyIssuances}
    JOIN lineage ON ${apiKeyIssuances.issuedByApiKeyId} = lineage.id
      AND ${apiKeyIssuances.workspaceId} = lineage.workspace_id
  )
  SELECT id FROM lineage
)`;

const revokeLineage = async (executor: DbExecutor, seed: SQL) => {
  await executor.transaction(async (tx) => {
    await tx
      .select({ id: apiKeyIssuances.apiKeyId })
      .from(apiKeyIssuances)
      .innerJoin(apiKeys, eq(apiKeys.id, apiKeyIssuances.apiKeyId))
      .where(inArray(apiKeyIssuances.apiKeyId, lineageOf(seed)))
      .for("update");

    const revoked = await tx
      .update(apiKeyIssuances)
      .set({ revokedAt: sql`now()` })
      .where(
        and(inArray(apiKeyIssuances.apiKeyId, lineageOf(seed)), isNull(apiKeyIssuances.revokedAt)),
      )
      .returning({ id: apiKeyIssuances.apiKeyId });

    const revokedIds = revoked.map((row) => row.id);
    await tx.update(apiKeys).set({ enabled: false }).where(inArray(apiKeys.id, revokedIds));
  });
};

/** That covers keys issued through them: a key made with a key acts for the same person. */
export const revokeKeysMadeBy = async (
  executor: DbExecutor,
  workspaceId: string,
  userId: string,
) => {
  await revokeLineage(
    executor,
    sql`${apiKeyIssuances.workspaceId} = ${workspaceId} AND ${apiKeyIssuances.createdByUserId} = ${userId}`,
  );
};

export const revokeKeysIssuedThroughConnectedApps = async (
  executor: DbExecutor,
  connectedAppIds: readonly string[],
) => {
  await revokeLineage(executor, inArray(apiKeyIssuances.issuedByConnectedAppId, connectedAppIds));
};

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
