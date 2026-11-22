import { highestScope } from "@repo/contract/access";
import { isUuid } from "@repo/contract/text";
import type { SQL } from "@repo/db";
import { and, desc, eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import {
  connectedApps,
  oauthAccessTokens,
  oauthClients,
  oauthRefreshTokens,
  users,
} from "@repo/db/drizzle-schema-auth";

import { revokeKeysIssuedThroughConnectedApps } from "../api-key/api-keys";
import { notFound } from "../errors";
import { pickByIdOrName } from "../names";
import { assertAdmin, hasScope } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { appIdentity } from "./connected-app-auth";

const lastTokenAt = sql<Date | null>`(
  SELECT max(${oauthAccessTokens.createdAt}) FROM ${oauthAccessTokens}
  WHERE ${oauthAccessTokens.clientId} = ${connectedApps.clientId}
    AND ${oauthAccessTokens.userId} = ${connectedApps.userId}
    AND ${oauthAccessTokens.workspaceId} = ${connectedApps.workspaceId}
)`.mapWith(oauthAccessTokens.createdAt);

const selectConnectedApps = async (workspace: WorkspaceContext, where: SQL | undefined) => {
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
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      personEmail: row.personEmail,
      personName: row.personName,
      scope: highestScope(row.scopes),
      verifiedDomain: app.verifiedDomain,
      yours: row.userId === viewer,
    };
  });
};

export const listConnectedApps = async (workspace: WorkspaceContext) => ({
  apps: await selectConnectedApps(
    workspace,
    hasScope(workspace, "admin") ? undefined : eq(connectedApps.userId, workspace.userId),
  ),
});

const issuedUnder = (
  table: typeof oauthAccessTokens | typeof oauthRefreshTokens,
  ids: readonly string[],
) =>
  sql`(${table.clientId}, ${table.userId}, ${table.workspaceId}) IN (
    SELECT ${connectedApps.clientId}, ${connectedApps.userId}, ${connectedApps.workspaceId}
    FROM ${connectedApps} WHERE ${inArray(connectedApps.id, ids)}
  )`;

const revokeConnectedApps = async (executor: DbExecutor, ids: readonly string[]) => {
  if (ids.length === 0) {
    return;
  }

  await revokeKeysIssuedThroughConnectedApps(executor, ids);
  await executor.delete(oauthAccessTokens).where(issuedUnder(oauthAccessTokens, ids));
  await executor.delete(oauthRefreshTokens).where(issuedUnder(oauthRefreshTokens, ids));
  await executor.delete(connectedApps).where(inArray(connectedApps.id, ids));
};

const lockConnectedApps = async (executor: DbExecutor, where: SQL | undefined) => {
  const rows = await executor
    .select({ id: connectedApps.id })
    .from(connectedApps)
    .where(where)
    .for("update");

  return rows.map((row) => row.id);
};

const NO_SUCH_APP = "No such connected app in this workspace.";

const findConnectedAppId = async (workspace: WorkspaceContext, ref: string) => {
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

/** Revoking the connected app the call comes through ends it too: this call still gets its answer. */
export const revokeConnectedApp = async (workspace: WorkspaceContext, ref: string) => {
  const id = await findConnectedAppId(workspace, ref);
  await db.transaction(async (tx) => {
    const [app] = await tx
      .select({ id: connectedApps.id, userId: connectedApps.userId })
      .from(connectedApps)
      .where(and(eq(connectedApps.id, id), eq(connectedApps.workspaceId, workspace.workspaceId)))
      .for("update");

    if (!app) {
      throw notFound(NO_SUCH_APP);
    }

    if (app.userId !== workspace.userId) {
      assertAdmin(workspace, "disconnect another person's app");
    }

    await revokeConnectedApps(tx, [app.id]);
  });

  return { revoked: true } satisfies { revoked: true };
};

export const revokeMemberConnectedApps = async (
  executor: DbExecutor,
  workspaceId: string,
  userId: string,
) => {
  await revokeConnectedApps(
    executor,
    await lockConnectedApps(
      executor,
      and(eq(connectedApps.workspaceId, workspaceId), eq(connectedApps.userId, userId)),
    ),
  );
};

/** Whoever reset the password shouldn't inherit the apps connected before. Other keys stay. */
export const revokePersonConnectedApps = async (userId: string) => {
  await db.transaction(async (tx) => {
    await revokeConnectedApps(tx, await lockConnectedApps(tx, eq(connectedApps.userId, userId)));
  });
};
