/**
 * Managing workspace API keys (the credential side lives in `api-key-auth.ts`). Only people
 * signed in to the workspace create, list and revoke keys. A key's token is returned once, at
 * creation; only its sha256 and a display prefix are stored, and the DTO never carries the hash.
 */
import type { ApiKey, ApiKeyScope, CreateApiKeyInput } from "@repo/contract/ai/ai-schema";
import { API_KEY_SCOPES } from "@repo/contract/ai/ai-schema";
import type { SQL } from "@repo/db";
import { and, count, desc, eq, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";

import { badRequest, forbidden, notFound } from "../crm/errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertAdmin, assertPerson } from "../workspace/workspace-context";
import { generateApiKey } from "./api-key-auth";

/** Unrevoked keys a workspace may hold at once. */
const MAX_ACTIVE_KEYS = 50;
const DAY_MS = 86_400_000;

const isScope = (scope: string): scope is ApiKeyScope =>
  API_KEY_SCOPES.some((known) => known === scope);

type ApiKeyRow = typeof apiKey.$inferSelect;

const toApiKey = (row: ApiKeyRow, createdByName: string | null): ApiKey => ({
  createdAt: row.createdAt.toISOString(),
  createdByName,
  expiresAt: row.expiresAt?.toISOString() ?? null,
  id: row.id,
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

/** Creates a key with the given scopes; the token is in the response and nowhere else. */
export const createApiKey = async (
  workspace: WorkspaceContext,
  input: CreateApiKeyInput,
): Promise<{ apiKey: ApiKey; token: string }> => {
  assertPerson(workspace);
  assertAdmin(workspace, "manage API keys");
  const { organizationId } = workspace;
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
  const generated = generateApiKey();
  const [row] = await db
    .insert(apiKey)
    .values({
      createdBy: workspace.userId,
      // The membership the key acts through: once it ends, so does the key (see api-key-auth).
      creatorMemberId: creator.id,
      expiresAt: input.expiresInDays ? new Date(Date.now() + input.expiresInDays * DAY_MS) : null,
      hash: generated.hash,
      name: input.name,
      organizationId,
      prefix: generated.prefix,
      // In the contract's order, once each.
      scopes: API_KEY_SCOPES.filter((scope) => input.scopes.includes(scope)),
    })
    .returning();
  if (!row) {
    throw new Error("The API key could not be created.");
  }
  return { apiKey: toApiKey(row, workspace.actor.name), token: generated.token };
};

/** The workspace's keys, newest first, revoked ones included. */
export const listApiKeys = async (workspace: WorkspaceContext): Promise<ApiKey[]> => {
  assertPerson(workspace);
  assertAdmin(workspace, "manage API keys");
  const rows = await keysWithCreator(eq(apiKey.organizationId, workspace.organizationId)).orderBy(
    desc(apiKey.createdAt),
    desc(apiKey.id),
  );
  return rows.map((row) => toApiKey(row.key, row.createdByName));
};

/** Revokes a key at once; revoking it again changes nothing. */
export const revokeApiKey = async (workspace: WorkspaceContext, id: string): Promise<ApiKey> => {
  assertPerson(workspace);
  assertAdmin(workspace, "manage API keys");
  const { organizationId } = workspace;
  await db
    .update(apiKey)
    .set({ revokedAt: sql`coalesce(${apiKey.revokedAt}, now())` })
    .where(and(eq(apiKey.organizationId, organizationId), eq(apiKey.id, id)));
  const [row] = await keysWithCreator(
    and(eq(apiKey.organizationId, organizationId), eq(apiKey.id, id)),
  );
  if (!row) {
    throw notFound("No such API key in this workspace.");
  }
  return toApiKey(row.key, row.createdByName);
};
