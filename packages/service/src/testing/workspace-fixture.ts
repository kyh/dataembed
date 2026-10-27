/**
 * Integration-test fixtures: a throwaway user + workspace in the test database, removed (with its
 * managed `ws_…` schema) afterwards. Only for `*.test.ts` files that run against a real Postgres.
 */
import { randomUUID } from "node:crypto";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, organization, user } from "@repo/db/drizzle-schema-auth";

import { managedSchemaName } from "../datasource/managed/schema-manager";
import { closeExternalPools, closeManagedPool, getManagedPool } from "../datasource/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";
import { createWorkspaceContext } from "../workspace/workspace-context";

export interface TestWorkspace {
  /** The owner's membership (`member.id`): what an API key they make records. */
  memberId: string;
  organizationId: string;
  /** Deletes the workspace (cascading to every CRM row) and drops its managed schema. */
  remove: () => Promise<void>;
  userId: string;
  /** A context acting as the workspace's owner (role `owner`). */
  workspace: ReturnType<typeof createWorkspaceContext>;
}

export const createTestWorkspace = async (name = "Test User"): Promise<TestWorkspace> => {
  const organizationId = randomUUID();
  const userId = randomUUID();
  const now = new Date();
  await db.insert(user).values({ email: `${userId}@example.com`, id: userId, name });
  await db.insert(organization).values({
    createdAt: now,
    id: organizationId,
    name: `${name}'s workspace`,
    slug: `test-${organizationId}`,
  });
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
    userId,
    workspace: createWorkspaceContext({
      actor: { id: userId, name, type: "user" },
      organizationId,
      role: "owner",
      userId,
    }),
  };
};

/** A person's membership of a workspace (`member.id`), as an API key they make records it. */
export const membershipOf = async (organizationId: string, userId: string) => {
  const row = await db.query.member.findFirst({ where: { organizationId, userId } });
  if (!row) {
    throw new Error(`${userId} is no member of ${organizationId}.`);
  }
  return row.id;
};

/** Closes every pool the suite may have opened, so the test process can exit. */
export const closeTestPools = async () => {
  await Promise.all([closeExternalPools(), closeManagedPool(), db.$client.end({ timeout: 2 })]);
};
