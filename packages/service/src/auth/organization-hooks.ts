/**
 * What happens to a workspace's own data when better-auth changes its organization (wired as
 * `organizationHooks` in `auth.ts`):
 * - an invitation grants admin or member, never owner (an owner promotes a member instead);
 * - a removed member's API keys are revoked — keys act for the person who made them — and so are
 *   the keys of a member who leaves on their own (`/organization/leave` skips better-auth's
 *   member-removal hooks, so `auth.ts` catches it with an after hook);
 * - a deleted workspace's managed schema (`ws_…`, its People, Companies, Deals and custom
 *   objects) is dropped and its connected sources' pools are closed. The data-source rows are
 *   read before the delete (the cascade removes them) and acted on after it succeeded.
 */
import { and, eq, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { APIError } from "better-auth/api";

import { closeDataSourcePool } from "../crm/adapters";
import type { DataSourceRow } from "../crm/dto";
import { createManagedSchemaManager } from "../datasource/managed/schema-manager";
import { z } from "zod";

const schemaManager = createManagedSchemaManager();

/** Data sources of workspaces being deleted, read before the cascade removes them. */
const pendingTeardowns = new Map<string, DataSourceRow[]>();

const INVITABLE_ROLES: ReadonlySet<string> = new Set(["admin", "member"]);

/**
 * Refuses an invitation for any role but exactly `admin` or `member` (`beforeCreateInvitation`):
 * nobody joins as an owner; an owner promotes a member once they joined.
 */
export const assertInvitableRole = (role: string) => {
  if (!INVITABLE_ROLES.has(role)) {
    throw new APIError("BAD_REQUEST", {
      message:
        "Invite people as an admin or a member. An owner can make them an owner once they've joined.",
    });
  }
};

/** Revokes every key `userId` created in the workspace (they were removed from it). */
export const revokeMemberApiKeys = async (organizationId: string, userId: string) => {
  await db
    .update(apiKey)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(apiKey.organizationId, organizationId),
        eq(apiKey.createdBy, userId),
        isNull(apiKey.revokedAt),
      ),
    );
};

/**
 * What `/organization/leave` returns on success: the membership that ended (on failure it returns
 * an error, which doesn't parse).
 */
export const leftMembershipSchema = z.object({
  organizationId: z.string().min(1),
  userId: z.string().min(1),
});

/** Before a workspace is deleted: remembers its data sources (the delete cascades to them). */
export const prepareWorkspaceTeardown = async (organizationId: string) => {
  pendingTeardowns.set(
    organizationId,
    await db.query.dataSource.findMany({ where: { organizationId } }),
  );
};

/**
 * After a workspace was deleted: drops its managed schema and closes its connected sources'
 * pools. Failures are logged; the workspace is gone either way.
 */
export const tearDownWorkspace = async (organizationId: string) => {
  const sources = pendingTeardowns.get(organizationId) ?? [];
  pendingTeardowns.delete(organizationId);
  for (const source of sources) {
    try {
      await (source.kind === "managed" && source.managedSchema
        ? schemaManager.dropSchema(source.managedSchema)
        : closeDataSourcePool(source));
    } catch (error) {
      console.error(`[auth] tearing down data source ${source.id} of a deleted workspace`, error);
    }
  }
};
