import { highestScope } from "@repo/contract/access";
import { isUuid } from "@repo/contract/crm/ref-schema";
import type { SQL } from "@repo/db";
import { and, desc, eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import {
  connectedApps,
  oauthAccessTokens,
  oauthClients,
  oauthRefreshTokens,
  users,
} from "@repo/db/drizzle-schema-auth";

import { revokeKeysIssuedThroughGrants } from "../api-keys/api-keys";
import type { DbExecutor } from "../crm/db-executor";
import { notFound } from "../crm/errors";
import { pickByIdOrName } from "../crm/names";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertAdmin, hasScope } from "../workspace/procedure-access";
import { appIdentity } from "./oauth-auth";

const lastTokenAt = sql<Date | null>`(
  SELECT max(${oauthAccessTokens.createdAt}) FROM ${oauthAccessTokens}
  WHERE ${oauthAccessTokens.clientId} = ${connectedApps.clientId}
    AND ${oauthAccessTokens.userId} = ${connectedApps.userId}
    AND ${oauthAccessTokens.workspaceId} = ${connectedApps.workspaceId}
)`.mapWith(oauthAccessTokens.createdAt);

const listGrants = async (workspace: WorkspaceContext, where: SQL | undefined) => {
  const viewer = workspace.userId;

  const rows = await db
    .select({
      clientDiscoveryId: oauthClients.clientDiscoveryId,
      clientId: oauthClients.clientId,
      clientName: oauthClients.name,
      createdAt: connectedApps.createdAt,
      id: connectedApps.id,
      lastUsedAt: lastTokenAt,
      personEmail: users.email,
      personName: users.name,
      scopes: connectedApps.scopes,
      userId: connectedApps.userId,
    })
    .from(connectedApps)
    .innerJoin(oauthClients, eq(oauthClients.clientId, connectedApps.clientId))
    .innerJoin(users, eq(users.id, connectedApps.userId))
    .where(and(eq(connectedApps.workspaceId, workspace.workspaceId), where))
    .orderBy(desc(connectedApps.createdAt), desc(connectedApps.id));

  return rows.map((row) => {
    const app = appIdentity({
      clientDiscoveryId: row.clientDiscoveryId,
      clientId: row.clientId,
      name: row.clientName,
    });

    return {
      appName: app.name,
      createdAt: (row.createdAt ?? new Date(0)).toISOString(),
      id: row.id,
      isYours: row.userId === viewer,
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      personEmail: row.personEmail,
      personName: row.personName,
      scope: highestScope(row.scopes),
      verifiedDomain: app.verifiedDomain,
    };
  });
};

export const listConnectedApps = async (workspace: WorkspaceContext) => ({
  apps: await listGrants(
    workspace,
    hasScope(workspace, "admin") ? undefined : eq(connectedApps.userId, workspace.userId),
  ),
});

const issuedUnder = (
  table: typeof oauthAccessTokens | typeof oauthRefreshTokens,
  consentIds: readonly string[],
) =>
  sql`(${table.clientId}, ${table.userId}, ${table.workspaceId}) IN (
    SELECT ${connectedApps.clientId}, ${connectedApps.userId}, ${connectedApps.workspaceId}
    FROM ${connectedApps} WHERE ${inArray(connectedApps.id, consentIds)}
  )`;

const revokeGrants = async (executor: DbExecutor, consentIds: readonly string[]) => {
  if (consentIds.length === 0) {
    return;
  }

  await revokeKeysIssuedThroughGrants(executor, consentIds);
  await executor.delete(oauthAccessTokens).where(issuedUnder(oauthAccessTokens, consentIds));
  await executor.delete(oauthRefreshTokens).where(issuedUnder(oauthRefreshTokens, consentIds));
  await executor.delete(connectedApps).where(inArray(connectedApps.id, consentIds));
};

const grantIds = async (executor: DbExecutor, where: SQL | undefined) => {
  const rows = await executor
    .select({ id: connectedApps.id })
    .from(connectedApps)
    .where(where)
    .for("update");

  return rows.map((row) => row.id);
};

const NO_SUCH_APP = "No such connected app in this workspace.";

const grantIdOf = async (workspace: WorkspaceContext, ref: string) => {
  const { apps } = await listConnectedApps(workspace);

  const app = pickByIdOrName(apps, ref, {
    describe: ({ id, personEmail }) => `${id} for ${personEmail}`,
    name: ({ appName }) => appName,
    noun: "connected apps",
  });

  if (app) {
    return app.id;
  }

  if (!isUuid(ref)) {
    throw notFound(NO_SUCH_APP);
  }

  return ref;
};

/** Revoking the grant the call comes through ends it too: this call still gets its answer. */
export const revokeConnectedApp = async (workspace: WorkspaceContext, ref: string) => {
  const id = await grantIdOf(workspace, ref);
  await db.transaction(async (tx) => {
    const [grant] = await tx
      .select({ id: connectedApps.id, userId: connectedApps.userId })
      .from(connectedApps)
      .where(and(eq(connectedApps.id, id), eq(connectedApps.workspaceId, workspace.workspaceId)))
      .for("update");

    if (!grant) {
      throw notFound(NO_SUCH_APP);
    }

    if (grant.userId !== workspace.userId) {
      assertAdmin(workspace, "disconnect another person's app");
    }

    await revokeGrants(tx, [grant.id]);
  });

  return { revoked: true } satisfies { revoked: true };
};

export const revokeMemberGrants = async (
  executor: DbExecutor,
  workspaceId: string,
  userId: string,
) => {
  await revokeGrants(
    executor,
    await grantIds(
      executor,
      and(eq(connectedApps.workspaceId, workspaceId), eq(connectedApps.userId, userId)),
    ),
  );
};

/** Whoever reset the password shouldn't inherit the apps connected before. Other keys stay. */
export const revokePersonGrants = async (userId: string) => {
  await db.transaction(async (tx) => {
    await revokeGrants(tx, await grantIds(tx, eq(connectedApps.userId, userId)));
  });
};
