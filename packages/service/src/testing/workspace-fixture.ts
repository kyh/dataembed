/**
 * Integration-test fixtures: a throwaway user + workspace in the test database, removed (with its
 * managed `ws_…` schema) afterwards. Only for `*.test.ts` files that run against a real Postgres.
 */
import { randomUUID } from "node:crypto";

import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { member, organization, user } from "@repo/db/drizzle-schema-auth";

import { generateApiKey } from "../api-keys/api-key-auth";
import { bootstrapWorkspace, seedWorkspace } from "../crm/bootstrap";
import { randomSlugSuffix, workspaceSlug } from "../crm/workspace-slug";
import { managedSchemaName } from "../datasource/managed/schema-manager";
import {
  closeExternalPools,
  closeManagedPool,
  getManagedPool,
} from "../datasource/postgres/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";
import { membershipIdOf } from "../workspace/membership";
import { createWorkspaceContext } from "../workspace/workspace-context";

export interface TestWorkspace {
  /** The owner's membership (`member.id`): what an API key they make records. */
  memberId: string;
  organizationId: string;
  /** Deletes the workspace (cascading to every CRM row) and drops its managed schema. */
  remove: () => Promise<void>;
  /** The workspace's slug: its pages are at `/<slug>`, and a session's calls name it. */
  slug: string;
  userId: string;
  /** A context acting as the workspace's owner (role `owner`). */
  workspace: ReturnType<typeof createWorkspaceContext>;
}

/**
 * A user and a workspace they own, bare: no managed source or objects until
 * `bootstrapTestWorkspace` (most suites need none).
 */
export const createTestWorkspace = async (name = "Test User"): Promise<TestWorkspace> => {
  const organizationId = randomUUID();
  const userId = randomUUID();
  const now = new Date();
  const workspaceName = `${name}'s workspace`;
  const slug = workspaceSlug(workspaceName, randomSlugSuffix());
  await db.insert(user).values({ email: `${userId}@example.com`, id: userId, name });
  await db
    .insert(organization)
    .values({ createdAt: now, id: organizationId, name: workspaceName, slug });
  const memberId = randomUUID();
  await db
    .insert(member)
    .values({ createdAt: now, id: memberId, organizationId, role: "owner", userId });
  return {
    memberId,
    organizationId,
    remove: async () => {
      // The managed pool ignores server notices ("drop cascades to …").
      await getManagedPool().unsafe(
        `DROP SCHEMA IF EXISTS ${quoteIdent(managedSchemaName(organizationId))} CASCADE`,
      );
      await db.delete(organization).where(eq(organization.id, organizationId));
      await db.delete(user).where(eq(user.id, userId));
    },
    slug,
    userId,
    workspace: createWorkspaceContext({
      actor: { id: userId, name, type: "user" },
      organizationId,
      role: "owner",
      userId,
    }),
  };
};

/**
 * Sets up a fixture's workspace as creating a workspace does (`bootstrapWorkspace`, in a
 * transaction of its own, then its sample records): People, Companies and Deals with their views.
 * A fixture starts bare, for the suites that need no managed source.
 */
export const bootstrapTestWorkspace = async (organizationId: string) => {
  await seedWorkspace(await db.transaction((tx) => bootstrapWorkspace(tx, organizationId)));
};

/** A workspace context acting as an API key with this scope (and no role: at most write). */
export const apiKeyWorkspace = (organizationId: string, scope: Scope) =>
  createWorkspaceContext({
    actor: { id: "00000000-0000-4000-8000-00000000a11c", name: "Test key", type: "api_key" },
    organizationId,
    scope,
  });

/** Adds a new person (named `name`) to a workspace with `role`; returns their user id. */
export const addMember = async (organizationId: string, role: MemberRole, name: string = role) => {
  const userId = randomUUID();
  await db.insert(user).values({ email: `${userId}@example.com`, id: userId, name });
  await db
    .insert(member)
    .values({ createdAt: new Date(), id: randomUUID(), organizationId, role, userId });
  return userId;
};

/** Sets a member's role in a workspace. */
export const setMemberRole = (organizationId: string, userId: string, role: MemberRole) =>
  db
    .update(member)
    .set({ role })
    .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)));

/** A person's membership of a workspace (`member.id`), as an API key they make records it. */
export const membershipOf = async (organizationId: string, userId: string) => {
  const id = await membershipIdOf(organizationId, userId);
  if (id === null) {
    throw new Error(`${userId} is no member of ${organizationId}.`);
  }
  return id;
};

/**
 * Stores an API key `creator` made in their workspace, as `createApiKey` would (named "Script"
 * unless an override says otherwise): its id, and its token.
 */
export const insertTestKey = async (
  creator: Pick<TestWorkspace, "memberId" | "organizationId" | "userId">,
  scope: Scope,
  overrides: { expiresAt?: Date; name?: string; revokedAt?: Date } = {},
) => {
  const generated = generateApiKey();
  const [row] = await db
    .insert(apiKey)
    .values({
      createdBy: creator.userId,
      creatorMemberId: creator.memberId,
      hash: generated.hash,
      name: "Script",
      organizationId: creator.organizationId,
      prefix: generated.prefix,
      scopes: [scope],
      ...overrides,
    })
    .returning({ id: apiKey.id });
  if (!row) {
    throw new Error("The test key could not be stored.");
  }
  return { id: row.id, token: generated.token };
};

/** Closes every pool the suite may have opened, so the test process can exit. */
export const closeTestPools = async () => {
  await Promise.all([closeExternalPools(), closeManagedPool(), db.$client.end({ timeout: 2 })]);
};
