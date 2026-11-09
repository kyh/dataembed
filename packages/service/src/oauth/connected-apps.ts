// Listing and revoking here is the one path (the provider's consent and client endpoints are
// disabled). Revoking a grant also revokes the API keys an agent made through it, and the keys made
// with those. Every query names the caller's workspace: another's grant is NOT_FOUND.
import { highestScope } from "@repo/contract/access";
import type { ConnectedApp, ConnectedApps } from "@repo/contract/oauth/connected-apps-schema";
import type { SQL } from "@repo/db";
import { and, desc, eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import {
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
  user,
} from "@repo/db/drizzle-schema-auth";

import { revokeKeysIssuedThroughGrants } from "../api-keys/api-keys";
import type { DbExecutor } from "../crm/db-executor";
import { badRequest, notFound } from "../crm/errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId, assertAdmin, hasScope } from "../workspace/workspace-context";
import { appIdentity } from "./oauth-auth";

const lastTokenAt = sql<Date | null>`(
  SELECT max(${oauthAccessToken.createdAt}) FROM ${oauthAccessToken}
  WHERE ${oauthAccessToken.clientId} = ${oauthConsent.clientId}
    AND ${oauthAccessToken.userId} = ${oauthConsent.userId}
    AND ${oauthAccessToken.referenceId} = ${oauthConsent.referenceId}
)`.mapWith(oauthAccessToken.createdAt);

const listGrants = async (workspace: WorkspaceContext, where: SQL | undefined) => {
  const viewer = actingPersonId(workspace);
  const rows = await db
    .select({
      clientDiscoveryId: oauthClient.clientDiscoveryId,
      clientId: oauthClient.clientId,
      clientName: oauthClient.name,
      createdAt: oauthConsent.createdAt,
      id: oauthConsent.id,
      lastUsedAt: lastTokenAt,
      personEmail: user.email,
      personName: user.name,
      scopes: oauthConsent.scopes,
      userId: oauthConsent.userId,
    })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .innerJoin(user, eq(user.id, oauthConsent.userId))
    .where(and(eq(oauthConsent.referenceId, workspace.organizationId), where))
    .orderBy(desc(oauthConsent.createdAt), desc(oauthConsent.id));
  return rows.map((row): ConnectedApp => {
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

export const listConnectedApps = async (workspace: WorkspaceContext): Promise<ConnectedApps> => ({
  apps: await listGrants(
    workspace,
    hasScope(workspace, "admin") ? undefined : eq(oauthConsent.userId, actingPersonId(workspace)),
  ),
});

const issuedUnder = (
  table: typeof oauthAccessToken | typeof oauthRefreshToken,
  consentIds: readonly string[],
) =>
  sql`(${table.clientId}, ${table.userId}, ${table.referenceId}) IN (
    SELECT ${oauthConsent.clientId}, ${oauthConsent.userId}, ${oauthConsent.referenceId}
    FROM ${oauthConsent} WHERE ${inArray(oauthConsent.id, consentIds)}
  )`;

/** The keys first: their lineage is read from the grant. */
const revokeGrants = async (executor: DbExecutor, consentIds: readonly string[]) => {
  if (consentIds.length === 0) {
    return;
  }
  await revokeKeysIssuedThroughGrants(executor, consentIds);
  await executor.delete(oauthAccessToken).where(issuedUnder(oauthAccessToken, consentIds));
  await executor.delete(oauthRefreshToken).where(issuedUnder(oauthRefreshToken, consentIds));
  await executor.delete(oauthConsent).where(inArray(oauthConsent.id, consentIds));
};

const grantIds = async (executor: DbExecutor, where: SQL | undefined) => {
  const rows = await executor
    .select({ id: oauthConsent.id })
    .from(oauthConsent)
    .where(where)
    .for("update");
  return rows.map((row) => row.id);
};

/** A grant id, or an app name (any case); an ambiguous name is BAD_REQUEST listing the ids. */
const grantIdOf = async (workspace: WorkspaceContext, ref: string) => {
  const { apps } = await listConnectedApps(workspace);
  if (apps.some((app) => app.id === ref)) {
    return ref;
  }
  const name = ref.toLowerCase();
  const named = apps.filter((app) => app.appName.toLowerCase() === name);
  if (named.length > 1) {
    throw badRequest(
      `${named.length} connected apps are named "${ref}": name it by id (${named.map((app) => `${app.id} for ${app.personEmail}`).join(", ")}).`,
    );
  }
  return named[0]?.id ?? ref;
};

/** Revoking the grant the call comes through ends it too: this call still gets its answer. */
export const revokeConnectedApp = async (
  workspace: WorkspaceContext,
  ref: string,
): Promise<{ revoked: true }> => {
  const id = await grantIdOf(workspace, ref);
  await db.transaction(async (tx) => {
    const [grant] = await tx
      .select({ id: oauthConsent.id, userId: oauthConsent.userId })
      .from(oauthConsent)
      .where(and(eq(oauthConsent.id, id), eq(oauthConsent.referenceId, workspace.organizationId)))
      .for("update");
    if (!grant) {
      throw notFound("No such connected app in this workspace.");
    }
    if (grant.userId !== actingPersonId(workspace)) {
      assertAdmin(workspace, "disconnect another person's app");
    }
    await revokeGrants(tx, [grant.id]);
  });
  return { revoked: true };
};

export const revokeMemberGrants = async (
  executor: DbExecutor,
  organizationId: string,
  userId: string,
) => {
  await revokeGrants(
    executor,
    await grantIds(
      executor,
      and(eq(oauthConsent.referenceId, organizationId), eq(oauthConsent.userId, userId)),
    ),
  );
};

/** Whoever reset the password shouldn't inherit the apps connected before. Other keys stay. */
export const revokePersonGrants = async (userId: string) => {
  await db.transaction(async (tx) => {
    await revokeGrants(tx, await grantIds(tx, eq(oauthConsent.userId, userId)));
  });
};
