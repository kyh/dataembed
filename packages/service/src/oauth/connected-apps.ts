/**
 * The apps connected to a workspace over OAuth: each is one person's grant (`oauth_consent`, whose
 * `reference_id` is the workspace), which the app's tokens act through. Listing and revoking them
 * is the one path (the provider's own consent and client endpoints are disabled):
 * - members see and revoke their own grants; owners and admins everyone's;
 * - revoking a grant deletes it with its tokens, and revokes the API keys an agent made through
 *   it (and the keys made with those), in one transaction;
 * - a membership that ends (removal, leaving) revokes the person's grants in that workspace, and a
 *   password reset revokes all of theirs; deleting a workspace deletes its grants and their
 *   tokens with it (their `reference_id` cascades).
 * Every query names the caller's workspace: a grant of another one is NOT_FOUND.
 */
import type { Scope } from "@repo/contract/access";
import { SCOPE_IDS } from "@repo/contract/access";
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
import { badRequest, forbidden, notFound } from "../crm/errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId, isWorkspaceAdmin } from "../workspace/workspace-context";
import { appIdentity } from "./oauth-auth";

const isScope = (scope: string): scope is Scope => SCOPE_IDS.some((known) => known === scope);

/** When the grant's app last got an access token. */
const lastTokenAt = sql<Date | null>`(
  SELECT max(${oauthAccessToken.createdAt}) FROM ${oauthAccessToken}
  WHERE ${oauthAccessToken.clientId} = ${oauthConsent.clientId}
    AND ${oauthAccessToken.userId} = ${oauthConsent.userId}
    AND ${oauthAccessToken.referenceId} = ${oauthConsent.referenceId}
)`.mapWith(oauthAccessToken.createdAt);

/** The workspace's grants matching `where`, newest first, as the connected apps list shows them. */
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
      scopes: row.scopes.filter(isScope),
      verifiedDomain: app.verifiedDomain,
    };
  });
};

/** The acting person's connected apps; for an owner or admin, everyone's. */
export const listConnectedApps = async (workspace: WorkspaceContext): Promise<ConnectedApps> => ({
  apps: await listGrants(
    workspace,
    isWorkspaceAdmin(workspace) ? undefined : eq(oauthConsent.userId, actingPersonId(workspace)),
  ),
});

/** Token rows (access or refresh) issued under one of the grants `consentIds`. */
const issuedUnder = (
  table: typeof oauthAccessToken | typeof oauthRefreshToken,
  consentIds: readonly string[],
) =>
  sql`(${table.clientId}, ${table.userId}, ${table.referenceId}) IN (
    SELECT ${oauthConsent.clientId}, ${oauthConsent.userId}, ${oauthConsent.referenceId}
    FROM ${oauthConsent} WHERE ${inArray(oauthConsent.id, [...consentIds])}
  )`;

/**
 * Revokes the grants `consentIds`: the API keys issued through them first (their lineage is read
 * from the grant), then the grants' tokens, then the grants.
 */
const revokeGrants = async (executor: DbExecutor, consentIds: readonly string[]) => {
  if (consentIds.length === 0) {
    return;
  }
  await revokeKeysIssuedThroughGrants(executor, consentIds);
  await executor.delete(oauthAccessToken).where(issuedUnder(oauthAccessToken, consentIds));
  await executor.delete(oauthRefreshToken).where(issuedUnder(oauthRefreshToken, consentIds));
  await executor.delete(oauthConsent).where(inArray(oauthConsent.id, [...consentIds]));
};

/** The ids of the grants matching `where`. */
const grantIds = async (executor: DbExecutor, where: SQL | undefined) => {
  const rows = await executor
    .select({ id: oauthConsent.id })
    .from(oauthConsent)
    .where(where)
    .for("update");
  return rows.map((row) => row.id);
};

/**
 * The grant `ref` names: a grant's id, or the name of one app the caller sees in
 * `listConnectedApps` (case-insensitively). BAD_REQUEST with the ids of the apps that share it.
 */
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

/**
 * Disconnects an app — named by its grant's id, or by its name (`grantIdOf`) — with its tokens
 * and the keys made through it. The acting person's own grant, or anyone's for an owner or
 * admin. Revoking the grant the call comes through ends it too: this call still gets its answer.
 */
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
    if (grant.userId !== actingPersonId(workspace) && !isWorkspaceAdmin(workspace)) {
      throw forbidden("Only owners and admins disconnect another person's app. Ask one.");
    }
    await revokeGrants(tx, [grant.id]);
  });
  return { revoked: true };
};

/** Revokes every grant `userId` made in the workspace: their membership is ending. */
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

/**
 * Revokes every grant `userId` made, in every workspace, with the keys made through them: their
 * password was reset, so whoever reset it shouldn't inherit the apps connected before. Their
 * other API keys stay: an admin manages those as the workspace's credentials.
 */
export const revokePersonGrants = async (userId: string) => {
  await db.transaction(async (tx) => {
    await revokeGrants(tx, await grantIds(tx, eq(oauthConsent.userId, userId)));
  });
};
